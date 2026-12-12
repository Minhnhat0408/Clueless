---
id: sd-035-load-balancing-algorithms
domain: sd
title: Load Balancing Algorithms
order: 35
section: Load Balancers
planned: true
roadmap: https://roadmap.sh/system-design
sources:
  - https://www.cloudflare.com/learning/performance/types-of-load-balancing-algorithms/
roadmapSummary: Load balancing algorithms determine how a load balancer picks which server handles the next request. Common approaches include round robin, which cycles through servers in order, least connections, which sends traffic to the server with the fewest active requests, and IP hash, which routes based on the client's address. The right algorithm depends on how uniform the workload and server capacity are.
---
