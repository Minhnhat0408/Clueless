---
id: sd-125-key-value-store
domain: sd
title: Key-Value Stores
order: 125
section: Databases
planned: true
roadmap: https://roadmap.sh/system-design
sources:
  - https://en.wikipedia.org/wiki/Key%E2%80%93value_database
  - https://stackoverflow.com/questions/4056093/what-are-the-disadvantages-of-using-a-key-value-table-over-nullable-columns-or
  - https://roadmap.sh/redis
  - https://www.youtube.com/watch?v=XCsS_NVAa1g
  - https://redis.io/docs/latest/
  - https://www.youtube.com/watch?v=jgpVdJB2sKQ
  - https://aws.amazon.com/dynamodb/
  - https://www.youtube.com/watch?v=2k2GINpO308
roadmapSummary: A key-value store organizes data as a simple collection of keys, each mapped to a value, with no fixed schema for the value's contents. This simplicity makes lookups by key very fast and the store easy to scale horizontally. Redis and DynamoDB are common examples, often used for caching or session storage.
---
