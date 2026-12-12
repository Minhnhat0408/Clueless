---
id: sd-029-caching-strategies
domain: sd
title: Caching Strategies (cache-aside, write-through, write-behind, refresh-ahead)
order: 29
section: Caching
planned: true
roadmap: https://roadmap.sh/system-design
sources:
  - https://www.slideshare.net/tmatyashovsky/from-cache-to-in-memory-data-grid-introduction-to-hazelcast
  - http://www.slideshare.net/tmatyashovsky/from-cache-to-in-memory-data-grid-introduction-to-hazelcast
  - https://www.enjoyalgorithms.com/blog/refresh-ahead-caching-pattern
  - http://www.slideshare.net/jboner/scalability-availability-stability-patterns/
  - https://learn.microsoft.com/en-us/azure/architecture/patterns/cache-aside
roadmapSummary: Cache-aside, also called lazy loading, is a caching strategy where the application checks the cache first, and on a miss, fetches the data from the database and writes it into the cache for next time. This keeps the cache populated only with data that has actually been requested. The downside is that a cache miss adds extra latency for that particular request.
---
