
# Collections

Collections are the content sources that clients access and fetch(bible) has an official collection that we maintain, but you can also create your own collection if you desire.

The official collection is at: https://v1.fetch.bible/

## Custom collections
You can create your own collection to either complement or replace the official one. This may be necessary if for example:
 * You want to package translations within an app
 * You've been granted access to restricted translations

You can still use the fetch(bible) client with your own collection by passing it your own endpoint. The order of endpoints determines their priority and the client will discover translations from as many endpoints as you provide it with.

## collector

`npm install @gracious.tech/fetch-collector`

The collector is a Node CLI for managing a collection. It's used to manage the official fetch(bible) collection, and you can use it to create your own as well.

While you can technically use it to recreate the official collection, it is better to clone our existing collection rather than start from scratch, as there is a lot of meta data that has been manually improved.

Run `npx fetch-collector --help` for usage.

### Publishing

The collector publishes to an AWS S3 bucket behind CloudFront (configured in `config.yaml`). Only content committed to git is published, so your collection's `dist` dir must be its own git repo:

```bash
git -C dist init
git -C dist add -A
git -C dist commit -m "Initial"
```

Publishing is then done in two steps, so you can review exactly what will change before anything does:

```bash
# Compare what's committed in dist with the server, for the given paths or globs
npx fetch-collector publish plan bibles/eng_example manifest.json
# Or everything changed since a commit, or everything at all
npx fetch-collector publish plan --since <commit>
npx fetch-collector publish plan --all

# Apply the plan it saved (deletions also need --allow-delete)
npx fetch-collector publish apply <plan-id>
```

Only files that differ from the server are uploaded. Applying is refused if the planned files have changed in git or on the server since the plan was made, so several people (or processes) can safely work on the same collection.
