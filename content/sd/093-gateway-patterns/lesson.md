---
id: sd-093-gateway-patterns
domain: sd
title: Gateway Routing, Offloading & Aggregation
order: 93
section: Design & Implementation
planned: true
roadmap: https://roadmap.sh/system-design
sources:
  - https://learn.microsoft.com/en-us/azure/architecture/patterns/gateway-routing
  - https://learn.microsoft.com/en-us/azure/architecture/patterns/gateway-offloading
  - https://learn.microsoft.com/en-us/azure/architecture/patterns/gateway-aggregation
roadmapSummary: Gateway routing uses a single entry point to route incoming requests to different backend services based on the request's path, headers, or other attributes. This lets a system present a unified API to clients while internally splitting functionality across multiple services. It also makes it easier to change backend services without affecting how clients connect.
---
