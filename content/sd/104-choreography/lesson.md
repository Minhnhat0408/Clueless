---
id: sd-104-choreography
domain: sd
title: Choreography
order: 104
section: Messaging
planned: true
roadmap: https://roadmap.sh/system-design
sources:
  - https://learn.microsoft.com/en-us/azure/architecture/patterns/choreography
roadmapSummary: Choreography is an approach to coordinating a distributed workflow where each service reacts to events and decides its own next action, rather than a central controller directing the process. Services publish events when they complete a step, and other services listen and respond accordingly. This keeps services loosely coupled but can make the overall flow harder to trace.
---
