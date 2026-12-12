---
id: sd-121-consistency-patterns
domain: sd
title: Consistency Patterns (weak, eventual, strong)
order: 121
section: Availability & Consistency
planned: true
roadmap: https://roadmap.sh/system-design
sources:
  - https://cs.fyi/guide/consistency-patterns-week-strong-eventual/
roadmapSummary: Consistency patterns describe how a distributed system keeps multiple copies of the same data in sync across nodes. Different patterns trade off how quickly all replicas reflect a write against how available the system stays during network issues. The common patterns are weak, eventual, and strong consistency, each suited to different types of applications.
---
