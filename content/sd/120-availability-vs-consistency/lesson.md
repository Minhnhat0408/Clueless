---
id: sd-120-availability-vs-consistency
domain: sd
title: Availability vs Consistency
order: 120
section: Availability & Consistency
planned: true
roadmap: https://roadmap.sh/system-design
sources:
  - https://github.com/henryr/cap-faq
  - https://robertgreiner.com/cap-theorem-revisited/
  - http://ksat.me/a-plain-english-introduction-to-cap-theorem
  - https://www.youtube.com/watch?v=_RbsFXWRZ10&t=1s
roadmapSummary: In a distributed system, availability and consistency often pull in opposite directions when a network partition happens. A system can either keep serving requests using potentially stale data, favoring availability, or refuse to respond until all nodes agree, favoring consistency. Which one a system prioritizes depends on the use case.
---
