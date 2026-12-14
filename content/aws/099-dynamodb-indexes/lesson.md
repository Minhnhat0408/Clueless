---
id: aws-099-dynamodb-indexes
domain: aws
title: "DynamoDB Indexes: LSI vs GSI"
order: 99
section: "NoSQL Databases & DynamoDB"
sources:
  - https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/SecondaryIndexes.html
  - https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/GSI.html
  - https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/LSI.html
  - https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/gsi-throttling.html
  - https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/bp-indexes-general-sparse-indexes.html
  - https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/HowItWorks.ReadConsistency.html
  - https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/ServiceQuotas.html
  - https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/Constraints.html
preQuestions:
  - "An Orders table has been in production for a year. You now need strongly consistent queries of a customer's orders sorted by amount instead of date. Can you add a local secondary index to the table?"
  - "A provisioned table has 1,000 WCU and uses 400. You add a global secondary index with only 50 WCU. Under heavy writes, which gets throttled: the index, the table writes, or nothing?"
---

# DynamoDB Indexes: LSI vs GSI

## The problem: one key, many questions

A DynamoDB table is fast only when you know its key. An `Orders` table keyed on `CustomerId` (partition key) and `OrderDate` (sort key) answers "orders of customer C, newest first" with one cheap Query. But product teams keep asking new questions: "all PENDING orders across customers", "customer C's biggest orders". Without an index, each new question becomes a **Scan** of the whole table, paying for every item read ([[aws-098-dynamodb-operations-consistency|Query vs Scan]]).

A **secondary index** gives the table another key to Query by.

## What an index is

A secondary index is a separate data structure holding a **copy** of selected attributes from its **base table**, organised under an **alternate key**. DynamoDB keeps it updated: every put, update or delete on the table is reflected in the index. Your application never writes to an index directly. You read an index with **Query** or **Scan**, naming the index.

What gets copied is the **projection**:

- `KEYS_ONLY`: the table's primary key plus the index key. This is the smallest index.
- `INCLUDE`: the keys plus non-key attributes you list.
- `ALL`: every attribute. This is the largest index, effectively a second copy of the data.

There are two kinds of secondary index, and they differ in nearly everything except purpose.

```mermaid
flowchart LR
    base["Base table: PK CustomerId, SK OrderDate"] -->|"same partition, sync"| lsi["LSI: PK CustomerId, SK Amount"]
    base -->|"own partitions, async"| gsi["GSI: PK Status, SK OrderDate"]
    lsi --> q1["Biggest orders of one customer, strong reads allowed"]
    gsi --> q2["All PENDING orders across customers, eventual only"]
```

## Local secondary index (LSI)

An LSI keeps the **same partition key** as the table and swaps in a **different sort key**. "Local" means each LSI partition is scoped to the base table partition with the same partition key value. It re-sorts one customer's items. It cannot search across customers.

- It must be defined **when the table is created**. You **cannot add an LSI to an existing table, or delete one**. This answers the first pre-question: no. Your options are a GSI, which is eventually consistent only, or a new table that you migrate into.
- At most **5** per table, and this is not adjustable.
- It supports **strongly consistent** reads, because it lives alongside the base table's items.
- It **shares the base table's capacity**: Queries on it consume the table's RCU, and index updates consume the table's WCU.
- You can request **non-projected attributes**. DynamoDB fetches them from the base table automatically, but each **fetch** is an extra read.
- **The 10 GB rule.** On a table with any LSI, an **item collection** (all table items plus all LSI entries sharing one partition key value) cannot exceed **10 GB**. Past that, writes that grow the collection fail with `ItemCollectionSizeLimitExceededException`. An unbounded collection, such as all events of one tenant forever, makes LSIs dangerous.

![Base table items and LSI items share the partition key S3, sorted by different keys](https://docs.aws.amazon.com/images/amazondynamodb/latest/developerguide/images/LSI_04.png)
*Figure: a base table and its LSI share one partition key value. Source: [DynamoDB guide: Local secondary indexes](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/LSI.html)*

## Global secondary index (GSI)

A GSI can have **any partition key** and an **optional sort key**, using any scalar attribute (string, number or binary). "Global" means a Query on it spans **all partitions of the table**. As of 2026, a GSI key can also be built from up to **4 attributes** for the partition key and up to **4** for the sort key (multi-attribute keys), so you no longer have to concatenate them into synthetic strings. The exam still assumes one attribute per key.

- It is stored in **its own partition space** and scales separately from the table.
- You can **add or delete it at any time**. DynamoDB backfills a new GSI from existing items while the table stays online.
- The default quota is **20** per table, and you can raise it.
- It is **eventually consistent only**. DynamoDB propagates table changes to a GSI **asynchronously**, normally within a fraction of a second, and strongly consistent reads on a GSI are not supported.
- It returns **only projected attributes**. There is no fetch from the table, so project what your queries need.
- Its key values **need not be unique**. Many items can share `Status = PENDING`.
- `GetItem` and `BatchGetItem` do not work on a GSI. Use Query.

### Write cost and back-pressure

A GSI has **its own capacity**. In provisioned mode it has its own RCU and WCU. It inherits the table's capacity mode.

- A table write that touches a GSI's key or projected attributes also writes to that GSI and consumes **GSI WCU**.
- Changing an indexed **key** value costs **two** index writes: delete the old entry, put the new one.
- A write that touches no indexed or projected attribute costs the GSI nothing.

Here is the trap in the second pre-question. For a table write to succeed, **the table and every affected GSI must have enough write capacity**. If a GSI cannot keep up, DynamoDB throttles **writes to the base table**, even though the table itself has spare WCU. AWS calls this **GSI back-pressure**. Their guidance: give a GSI write capacity **at least equal to** the base table's, or use on-demand mode.

## Sparse indexes

DynamoDB writes an index entry **only when the item has the index key attributes**. Items without them do not appear in the index. So if only unshipped orders carry a `PendingSince` attribute, and you remove it at shipment, a GSI keyed on it contains **only pending orders**. Querying it is cheap, and writes to shipped orders cost the index nothing. This is a **sparse index**.

## Choosing

| | LSI | GSI |
|---|---|---|
| Partition key | Same as table | Any attribute |
| When created | Table creation only | Any time |
| Max per table | 5 (fixed) | 20 (default, adjustable) |
| Consistency | Eventual or **strong** | **Eventual only** |
| Capacity | Table's | Its own, and can throttle table writes |
| Size limit | 10 GB per partition key value | None |
| Non-projected attributes | Fetched from table | Not available |

Default to a **GSI**. Choose an **LSI** only when you need **strong consistency** on an alternative sort order within a partition key, you know it **at table-creation time**, and item collections will stay well under 10 GB.

## Worked scenario: designing Orders up front

Access patterns:

1. A customer's orders by date. This is the base table.
2. A customer's orders by amount, read right after checkout, so strongly consistent. This is an **LSI**.
3. All pending orders across customers, oldest first. This is a sparse **GSI**.

```bash
aws dynamodb create-table --table-name Orders \
  --attribute-definitions \
    AttributeName=CustomerId,AttributeType=S AttributeName=OrderDate,AttributeType=S \
    AttributeName=Amount,AttributeType=N AttributeName=Status,AttributeType=S \
    AttributeName=PendingSince,AttributeType=S \
  --key-schema AttributeName=CustomerId,KeyType=HASH AttributeName=OrderDate,KeyType=RANGE \
  --local-secondary-indexes '[{"IndexName":"ByAmount","KeySchema":[{"AttributeName":"CustomerId","KeyType":"HASH"},{"AttributeName":"Amount","KeyType":"RANGE"}],"Projection":{"ProjectionType":"KEYS_ONLY"}}]' \
  --global-secondary-indexes '[{"IndexName":"Pending","KeySchema":[{"AttributeName":"Status","KeyType":"HASH"},{"AttributeName":"PendingSince","KeyType":"RANGE"}],"Projection":{"ProjectionType":"INCLUDE","NonKeyAttributes":["Amount"]}}]' \
  --billing-mode PAY_PER_REQUEST
```

The LSI had to be declared here, because it cannot be added later. The GSI could be added later, but a single `Status = PENDING` partition key would be a hot key at high volume. You would shard it (`PENDING#1` to `PENDING#10`), or rely on the sparse `PendingSince` attribute and a higher-cardinality key. Using on-demand mode sidesteps GSI WCU sizing. In provisioned mode, the GSI would need WCU at least equal to the table's.

## Exam tips & traps

- **Stem keywords:** "query by an attribute that is not the primary key" or "new access pattern on an existing table" → **GSI**. "Alternative sort order for the same partition key **with strongly consistent reads**" → **LSI**, planned at creation.
- **Classic wrong answer:** "add an LSI to the existing table". LSIs exist only from table creation.
- **Trap:** "strongly consistent read from a GSI". It is not supported.
- **Trap:** "table writes throttle although the table has spare WCU" → an **under-provisioned GSI** (back-pressure). Give the GSI WCU ≥ the table's, or use on-demand.
- **"Index only the flagged items"** → **sparse index**. **"Reduce index storage and write cost"** → project `KEYS_ONLY` or `INCLUDE`.
- Numbers: LSI **5** (hard). GSI **20** (default, adjustable). **10 GB** per partition key value with LSIs.
