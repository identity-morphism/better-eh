# Security

## Reporting

Report privately through GitHub's
[security advisories](https://github.com/identity-morphism/better-eh/security/advisories/new), not a
public issue.

## What the script touches

Better EH runs in your browser as a userscript. It has no server, sends no telemetry, and stores
everything in your manager's value store and this origin's session storage.

Outbound requests go to the site you are already on (`e-hentai.org`, `exhentai.org`, and the image
and forum hosts its pages link) plus the two tag asset mirrors, `raw.githubusercontent.com` and
`cdn.jsdelivr.net`. Each downloaded asset is cached for seven days. A failed refresh suppresses
the next attempt for an hour, and the userscript menu can refresh on demand.

## Credentials

The script reads the site's own session through the page; it never asks for a password and never
writes cookies. Your `ipb_member_id`, `ipb_pass_hash`, `sk` and `igneous` values leave the browser
only to the site.

Strip those values, and any gallery token in `/g/<id>/<token>/`, before posting a URL or screenshot
in an issue.

## Installing

Install from the [Sleazy Fork listing](https://sleazyfork.org/en/scripts/606064-better-eh) or a
release from this repository. A bundle from anywhere else can carry anything.
