---
id: sd-083-application-layer
domain: sd
title: Application Layer
order: 83
section: Application Layer
planned: true
roadmap: https://roadmap.sh/system-design
sources:
  - http://lethain.com/introduction-to-architecting-systems-for-scale/#platform_layer
roadmapSummary: The application layer is where the core business logic of a system runs, separate from the data storage layer and the presentation layer. Keeping this layer independent allows it to scale horizontally by running multiple instances behind a load balancer. It often gets broken down into smaller services, such as microservices, as a system grows.
---
