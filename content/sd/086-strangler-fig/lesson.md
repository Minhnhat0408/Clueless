---
id: sd-086-strangler-fig
domain: sd
title: Strangler Fig
order: 86
section: Design & Implementation
planned: true
roadmap: https://roadmap.sh/system-design
sources:
  - https://martinfowler.com/bliki/StranglerFigApplication.html
  - https://learn.microsoft.com/en-us/azure/architecture/patterns/strangler-fig
  - https://docs.aws.amazon.com/prescriptive-guidance/latest/cloud-design-patterns/strangler-fig.html
  - https://docs.getunleash.io/guides/feature-flags-for-migrations#strangler-fig
roadmapSummary: The strangler fig pattern migrates a legacy system one piece of functionality at a time instead of rewriting it all at once. A facade or proxy in front of the legacy system routes each request either to the old code or to the new service that replaces it, so clients keep using the same interface. Once all functionality has moved, the legacy system is decommissioned and the facade removed.
---
