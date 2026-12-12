---
id: sd-070-asynchronism
domain: sd
title: Asynchronism
order: 70
section: Asynchronism
planned: true
roadmap: https://roadmap.sh/system-design
sources:
  - https://medium.com/inspiredbrilliance/patterns-for-microservices-e57a2d71ff9e
  - http://mechanical-sympathy.blogspot.com/2012/05/apply-back-pressure-when-overloaded.html
  - https://en.wikipedia.org/wiki/Little%27s_law
  - https://www.youtube.com/watch?v=1KRYH75wgy4
roadmapSummary: Asynchronism refers to designing a system so that operations do not have to complete in a strict sequence before moving on. Instead of waiting for a slow task to finish, the system can queue it up and continue handling other work. This approach improves responsiveness and throughput, especially for tasks that are slow or unpredictable in duration.
---
