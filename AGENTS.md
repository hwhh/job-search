Gate: `npm run build && npm test`
Reviewer check: `check`

`check` is the CI job in `.github/workflows/ci.yml`: it runs the gate, it doesn't judge the change. A pull request can edit its own workflow, so review evidence is the independent verifier's `evidence/verified` status plus its verdict comment.
