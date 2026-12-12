---
id: sd-152-noisy-neighbor
domain: sd
title: Noisy Neighbor
order: 152
section: Performance Antipatterns
planned: true
roadmap: https://roadmap.sh/system-design
sources:
  - https://learn.microsoft.com/en-us/azure/architecture/antipatterns/noisy-neighbor/noisy-neighbor
roadmapSummary: The noisy neighbor problem occurs when one tenant or workload on a shared resource consumes a disproportionate amount of capacity, degrading performance for other tenants sharing the same infrastructure. It commonly shows up in multi-tenant systems or shared cloud infrastructure. Solutions include resource quotas, throttling, and isolating workloads onto separate resources.
---
