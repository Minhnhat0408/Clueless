---
id: sd-030-server-side-caching
domain: sd
title: Server-side Caching (application, database, web server)
order: 30
section: Caching
planned: true
roadmap: https://roadmap.sh/system-design
sources:
  - https://github.com/donnemartin/system-design-primer#application-caching
  - https://roadmap.sh/redis
  - https://www.youtube.com/watch?v=XCsS_NVAa1g
  - https://redis.io/docs/latest/
  - https://www.youtube.com/watch?v=jgpVdJB2sKQ
  - https://github.com/memcached/memcached#readme
  - https://www.tutorialspoint.com/memcached/index.htm
  - https://www.youtube.com/watch?v=Gyy1SiE8avE
  - https://aws.amazon.com/caching/database-caching/
  - https://www.prisma.io/dataguide/managing-databases/introduction-database-caching
  - https://medium.com/@sesmiat/database-caching-strategies-f5e40c3c9b74
roadmapSummary: Application caching stores computed results or frequently used data directly within the application layer, often in memory, to avoid repeating expensive operations. It can cache anything from database query results to rendered page fragments. Because it lives close to the application code, it typically offers very low latency.
---
