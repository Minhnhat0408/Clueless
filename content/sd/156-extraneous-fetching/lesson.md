---
id: sd-156-extraneous-fetching
domain: sd
title: Extraneous Fetching
order: 156
section: Performance Antipatterns
planned: true
roadmap: https://roadmap.sh/system-design
sources:
  - https://learn.microsoft.com/en-us/azure/architecture/antipatterns/extraneous-fetching/
roadmapSummary: Extraneous fetching happens when an application retrieves more data than it actually needs for a given operation, wasting bandwidth and processing time. This often occurs from overly broad queries or APIs that always return full objects regardless of what the caller uses. Fetching only the required fields reduces unnecessary load on the system.
---
