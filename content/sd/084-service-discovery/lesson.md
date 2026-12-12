---
id: sd-084-service-discovery
domain: sd
title: Service Discovery
order: 84
section: Application Layer
planned: true
roadmap: https://roadmap.sh/system-design
sources:
  - https://github.com/donnemartin/system-design-primer#Service-Discovery
  - https://en.wikipedia.org/wiki/Service-oriented_architecture
roadmapSummary: Service discovery is the mechanism that lets services in a distributed system find each other's network locations without hardcoding IP addresses. As services scale up, down, or move between hosts, a service discovery system keeps track of where each instance currently lives. Tools like Consul, etcd, or built-in mechanisms in orchestration platforms handle this automatically.
---
