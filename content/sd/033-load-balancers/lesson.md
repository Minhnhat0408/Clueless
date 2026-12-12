---
id: sd-033-load-balancers
domain: sd
title: Load Balancers
order: 33
section: Load Balancers
planned: true
roadmap: https://roadmap.sh/system-design
sources:
  - https://cs.fyi/guide/scalability-for-dummies
  - https://blog.nginx.org/blog/inside-nginx-how-we-designed-for-performance-scale
  - http://www.haproxy.org/download/1.2/doc/architecture.txt
roadmapSummary: A load balancer distributes incoming traffic across multiple servers so no single server becomes overwhelmed. It also improves availability, since traffic can be rerouted away from a failed server automatically. Load balancers can operate at different layers of the network stack and use various algorithms to decide where each request goes.
---
