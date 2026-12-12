---
id: sd-105-claim-check
domain: sd
title: Claim Check
order: 105
section: Messaging
planned: true
roadmap: https://roadmap.sh/system-design
sources:
  - https://learn.microsoft.com/en-us/azure/architecture/patterns/claim-check
roadmapSummary: Split a large message into a claim check and a payload. Send the claim check to the messaging platform and store the payload to an external service. This pattern allows large messages to be processed, while protecting the message bus and the client from being overwhelmed or slowed down. This pattern also helps to reduce costs, as storage is usually cheaper than resource units used by the messaging platform.
---
