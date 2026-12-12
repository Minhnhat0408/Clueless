---
id: sd-034-lb-vs-reverse-proxy
domain: sd
title: Load Balancer vs Reverse Proxy
order: 34
section: Load Balancers
planned: true
roadmap: https://roadmap.sh/system-design
sources:
  - https://www.nginx.com/resources/glossary/reverse-proxy-vs-load-balancer/
  - https://blog.nginx.org/blog/inside-nginx-how-we-designed-for-performance-scale
  - http://www.haproxy.org/download/1.2/doc/architecture.txt
  - https://en.wikipedia.org/wiki/Reverse_proxy
roadmapSummary: A load balancer and a reverse proxy both sit in front of backend servers, but they serve different primary purposes. A load balancer's main job is distributing traffic across multiple servers, while a reverse proxy's main job is forwarding requests to a backend and adding features like caching, compression, or SSL termination. In practice, many tools combine both roles.
---
