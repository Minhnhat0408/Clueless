---
id: aws-098-dynamodb-operations-consistency
domain: aws
title: "DynamoDB Operations, Consistency & Performance"
order: 98
section: "NoSQL Databases & DynamoDB"
sources:
  - https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/read-write-operations.html
  - https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/Query.KeyConditionExpressions.html
  - https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/Query.FilterExpression.html
  - https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/Scan.html
  - https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/bp-query-scan.html
  - https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/HowItWorks.ReadConsistency.html
  - https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/transaction-apis.html
  - https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/Constraints.html
  - https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/Expressions.ConditionExpressions.html
  - https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/DynamoDBMapper.OptimisticLocking.html
  - https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/bp-partition-key-sharding.html
  - https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/bp-partition-key-uniform-load.html
  - https://docs.aws.amazon.com/amazondynamodb/latest/APIReference/API_BatchWriteItem.html
  - https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/DAX.consistency.html
preQuestions:
  - "A Query reads 1,000 items for one customer, and a filter expression throws away all but 2 of them. Do you pay read capacity for 2 items or for 1,000?"
  - "A user saves a profile change, and the app immediately calls GetItem with default settings to show it. Is the new value guaranteed to come back?"
---

# DynamoDB Operations, Consistency & Performance

## The problem: same data, wildly different bills

[[aws-097-dynamodb-architecture-capacity|The previous lesson]] showed how DynamoDB hashes the partition key to a partition and meters throughput in capacity units. Two applications can store the same table and still see a 100× difference in cost and latency, because of *how* they read and write. This lesson covers which operation reads how much, what "consistent" means, how writes stay safe under concurrency, and how to keep traffic spread out.

## Reading: GetItem, Query, Scan

**GetItem** fetches one item by its **full primary key**. It reads exactly one item, so the cost is that item's size rounded up to 4 KB. **BatchGetItem** bundles up to **100** GetItems (16 MB total) into one call. Each item is still rounded up to 4 KB separately.

**Query** reads one **item collection**. You must give the partition key as an **equality** condition, and you may narrow the sort key with `=`, `<`, `<=`, `>`, `>=`, `BETWEEN` or `begins_with`. DynamoDB walks to one partition and reads a contiguous, sorted range. The sizes of all matching items are **summed, then rounded up** once. So 10 items totalling 40.8 KB cost 44 KB, which is 11 RCU strongly consistent or 5.5 eventually consistent.

**Scan** reads **every item** in the table or index, page by page. It costs the size of **everything evaluated**, not what is returned.

Two details catch people out:

- A **filter expression** runs **after** the items are read and **before** they are returned. It shrinks the response, not the bill. That answers the first pre-question: you pay for 1,000 items. A **projection expression** (returning fewer attributes) does not reduce the cost either.
- Each Query or Scan call returns at most **1 MB**, and that limit applies *before* the filter. A heavily filtered Query can return a page with 0 items plus a `LastEvaluatedKey`. Keep paginating until it is absent.

```mermaid
flowchart TD
    need["Need items"] --> full{"Know the full primary key?"}
    full -->|"Yes"| gi["GetItem or BatchGetItem"]
    full -->|"No"| pk{"Know one partition key value?"}
    pk -->|"Yes"| q["Query, sort key condition narrows the range"]
    pk -->|"No"| idx{"Index keyed on the attribute?"}
    idx -->|"Yes"| qi["Query the index"]
    idx -->|"No"| sc["Scan, pays for the whole table"]
    sc --> fix["Usually better: add a GSI"]
```

A **parallel scan** splits a Scan into segments (`TotalSegments`, AWS suggests starting at about one segment per 2 GB) that workers read concurrently. It finishes sooner but burns capacity faster, so use it for offline jobs, not in the request path.

## Consistency: what a read can see

Every write is stored on replicas in multiple Availability Zones. A successful write (HTTP 200) is durable, but the replicas may not all have it yet at the instant of your next read.

- **Eventually consistent** reads are the **default**. They may miss a write that completed a moment ago. Repeating the read shortly after returns the new value. They cost **half** as much.
- **Strongly consistent** reads (`ConsistentRead=true` on GetItem, Query or Scan) return a result reflecting **all prior successful writes**, at full cost. They are available on **tables and local secondary indexes only**, not on global secondary indexes or streams ([[aws-099-dynamodb-indexes|indexes]]).

So for the second pre-question: no, a default GetItem may return the old profile. Set `ConsistentRead=true` for read-your-own-write screens. DynamoDB also guarantees **read-committed** isolation: a read never returns data from a write that did not ultimately succeed.

## Writing safely

**PutItem** replaces the whole item. **UpdateItem** changes attributes, but it is billed on the **larger of the item's size before and after** the update, not on the bytes you changed. Updating one counter on a 10 KB item costs 10 WCU. **DeleteItem** is billed on the deleted item's size.

**Conditional writes** make a write succeed only if a condition holds:

- `attribute_not_exists(PK)`: create the item, but never overwrite an existing one.
- `version = :expected`: **optimistic locking**. Each item carries a version number. A writer updates only if the version is still the one it read, then increments it. A concurrent writer's update fails with `ConditionalCheckFailedException` and must re-read and retry.

A failed conditional write **still consumes write capacity**.

**BatchWriteItem** sends up to **25** puts or deletes (16 MB) in one call. Each put or delete is atomic, but **the batch is not**: some may succeed while others come back in `UnprocessedItems`, which you must retry.

**Transactions** (`TransactWriteItems`, `TransactGetItems`) are **all-or-nothing**:

- up to **100** distinct items and **4 MB**, in one or more tables;
- all in the **same account and Region**;
- no two actions may touch the **same item**;
- a **client token** makes `TransactWriteItems` idempotent for **10 minutes**, so a retry after a timeout does not apply the transfer twice.

The cost and cross-Region caveats of transactions are covered in [[aws-050-database-models-acid-base|ACID vs BASE]].

## Performance: keeping traffic spread out

**Hot keys.** If one partition key value gets most of the writes, such as today's date or a celebrity's ID, it hits the partition ceiling (about 1,000 write units and 3,000 read units per second for one partition, see the previous lesson). The best fix is a **higher-cardinality key**. When the access pattern really is "everything for today", use **write sharding**: append a suffix to the key.

- **Random suffix**: `2026-12-14.1` … `2026-12-14.200` spreads writes across 200 key values. To read the day back, you Query all 200 suffixes and merge the results.
- **Calculated suffix**: derive the suffix from something you know at read time, such as a hash of the order ID, so a single-item read knows exactly which shard to hit.

**Scan in the request path.** Replace it with a Query on a GSI keyed on the attribute you filter by.

**Hot reads of the same items.** Cache them with DAX ([[aws-101-dax-elasticache|DAX & ElastiCache]]). Note that strongly consistent reads pass through DAX without being cached.

**Throttling.** The SDKs retry throttled requests with **exponential backoff**. Persistent throttling is a design problem (key or capacity), not a retry problem.

**Large attributes.** Keep items small, because every read rounds up to 4 KB per item and every update pays for the whole item. Move blobs to S3.

## Worked scenario: an inventory counter without lost updates

Two warehouse workers reserve stock for the same SKU at the same moment. Both read `{ "sku": "A-1", "qty": 10, "ver": 7 }`. Without protection, both write `qty: 9`, and one reservation is lost.

With optimistic locking, each worker sends (illustrative):

```bash
aws dynamodb update-item --table-name Inventory \
  --key '{"sku":{"S":"A-1"}}' \
  --update-expression "SET qty = qty - :one, ver = ver + :one" \
  --condition-expression "ver = :v AND qty >= :one" \
  --expression-attribute-values '{":one":{"N":"1"},":v":{"N":"7"}}' \
  --return-consumed-capacity TOTAL
```

The first update succeeds and sets `ver` to 8. The second fails with `ConditionalCheckFailedException`, still consuming about 1 WCU, re-reads `qty 9, ver 8`, and retries successfully. Final `qty` is 8, which is correct. If the reservation also had to create an order item atomically, you would move both writes into one `TransactWriteItems` with a client token.

## Exam tips & traps

- **Stem keywords:** "retrieve by key efficiently" → **Query/GetItem**. "Application Scans and is slow or expensive" → add a **GSI** and Query it. "Must always read the latest value" → **strongly consistent read** on the table or LSI.
- **Classic wrong answer:** adding a **filter expression** to cut read cost. Filters apply after the read, so you pay for everything read.
- **Trap:** "strongly consistent read on a GSI". It is not supported. GSIs are eventually consistent only.
- **Trap:** BatchWriteItem for all-or-nothing updates. Batches can **partially succeed**. Use **TransactWriteItems**.
- **"Prevent two users overwriting each other"** → **conditional write / optimistic locking** with a version attribute. It is cheaper than a transaction for a single item.
- **"Throttling on one key, table has spare capacity"** → hot partition. Use a better key or **write sharding**.
- Numbers: Query/Scan page **1 MB**. BatchGetItem **100** items. BatchWriteItem **25** items. Transactions **100** items, **4 MB**. Client token **10 min**. Eventually consistent = **half** the RCU.
