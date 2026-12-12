---
id: sd-163-retry
domain: sd
title: Retry
order: 163
section: Reliability Patterns
planned: true
roadmap: https://roadmap.sh/system-design
sources:
  - https://learn.microsoft.com/en-us/azure/architecture/patterns/retry
roadmapSummary: The retry pattern automatically re-attempts a failed operation, under the assumption that many failures in distributed systems are transient and will succeed if tried again shortly after. Retries are usually combined with strategies like exponential backoff to avoid overwhelming a struggling service. Care is needed to ensure the retried operation is safe to repeat, ideally by making it idempotent.
---
