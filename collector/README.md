
# fetch(bible) collector

A node CLI for managing a [fetch(bible) collection](https://fetch.bible/access/collections/).

Run `npx fetch-collector --help` for usage.

Publishing requires your collection's `dist` dir to be its own git repo, as only committed content
is published. Review changes with `publish plan <paths>`, then upload them with
`publish apply <plan-id>`. See the [collections docs](https://fetch.bible/access/collections/).
