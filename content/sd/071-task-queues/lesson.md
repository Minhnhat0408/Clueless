---
id: sd-071-task-queues
domain: sd
title: Task Queues
order: 71
section: Asynchronism
planned: true
roadmap: https://roadmap.sh/system-design
sources:
  - https://docs.celeryq.dev/en/stable/
roadmapSummary: A task queue holds units of work, called tasks, that are processed asynchronously by one or more worker processes. Producers add tasks to the queue, and workers pull tasks off and execute them independently of the request that created them. This decouples slow or resource-intensive work from the main application flow.
---
