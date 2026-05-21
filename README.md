# lichessgame

Static site for a small Lichess game viewer.

## What I added
- `.gitignore` — common ignores for Node/macOS and Vercel

## Prepare & push repository
Run these locally in the project root.

Create commit and push (if you don't have a GitHub remote yet):

```bash
git init
git checkout -b main
git add .
git commit -m "Initial commit"
```

Create a GitHub repo and push (option A: GitHub CLI):

```bash
# requires `gh` and that you're logged in
gh repo create --public --source=. --remote=origin --push
```

Option B (manual):

```bash
# create a new repo on GitHub via the website
git remote add origin git@github.com:<YOUR_USERNAME>/<REPO>.git
git push -u origin main
```

## Vercel deployment
1. Go to https://vercel.com/new and import the repository from GitHub.
2. For a static site with this layout, Vercel auto-detects and deploys. No build step required.
3. If you want to customize routes or functions, edit `vercel.json`.

## Next steps I can do
- Attempt to create the GitHub repo for you (requires `gh` CLI and auth).
- Configure a GitHub Action or additional CI if you want.
