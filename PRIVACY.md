# Unanswered privacy policy

Last updated: 18 December 2026

Unanswered is a Forge app for Jira Service Management and Confluence. This page explains what data it reads, what it stores, where, and for how long.

## Where the app runs

Unanswered runs entirely on Atlassian Forge. Its code, storage and AI model calls are hosted by Atlassian. The app declares no external network access, so no data is sent outside Atlassian.

## What it reads

In the service projects where an administrator sets it up, the app reads:

- resolved requests: key, summary, description, requester, created and resolved dates, and public comments;
- pages in the Confluence space chosen as the knowledge base, and pages in other spaces that agents linked to or that match a repeat question;
- the permissions of the signed-in user, to check what they may see.

## What it stores

In Atlassian-hosted Forge storage, for each set-up service project:

- the repeat questions it found: a label, keywords and word statistics;
- for each question, the keys, summaries, dates and requester account IDs of the requests that asked it, and the page IDs agents linked;
- drafts it created: the draft text, the request keys each line came from, and the account ID of the person who created it;
- an activity log of actions taken in the app, with the account ID of the person who took them;
- settings, scan status and the app's monthly AI usage totals;
- if the sample desk was loaded, the keys and page IDs it created and the account IDs and `example.com` email addresses of sample customers it created, so they can be removed later.

The app does not store names, email addresses or full comment text, except the draft content a user chooses to create.

## AI processing

When a user selects "Draft with AI", the app sends the topic label, up to 10 request summaries and descriptions, and the agents' answers to a model through Atlassian's Forge LLMs service. Inference runs on Atlassian's infrastructure. The app does not send data to any other AI provider.

## What it writes

Only when a signed-in user asks it to, and as that user: private draft pages in Confluence, public replies on requests, and, if an administrator loads the sample desk, sample requests, customers and pages.

## Retention and deletion

Stored data is refreshed at every scan, and requests that no longer belong to a question are removed from it. Everything the app stores lives in Forge storage for the installation, and Atlassian deletes it after the app is uninstalled, under Atlassian's Forge data retention policy.

## Contact

Questions about this policy: open an issue in the project repository, or contact the developer listed on the app's installation page.
