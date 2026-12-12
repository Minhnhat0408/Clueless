---
id: sd-036-layer-4-vs-layer-7-load-balancing
domain: sd
title: Layer 4 vs Layer 7 Load Balancing
order: 36
section: Load Balancers
planned: true
roadmap: https://roadmap.sh/system-design
sources:
  - https://www.f5.com/glossary/layer-4-load-balancing
roadmapSummary: Layer 7 load balancing operates at the application layer of the network stack, meaning it can inspect the actual content of a request, such as the URL, headers, or cookies. This allows routing decisions based on the content of the request itself, like sending API traffic to one set of servers and image requests to another. It offers more flexibility than lower-layer balancing but requires more processing per request.
---
