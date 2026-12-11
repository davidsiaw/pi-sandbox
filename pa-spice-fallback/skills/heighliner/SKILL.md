---
name: heighliner
description: This sandbox started WITHOUT a spice server, so heighliner (formerly kaiser) cannot run here. Read this before doing anything with a project that has a Kaiserfile, Steerfile, Heighliner.config or heighliner.config - starting it, running rspec / rubocop / migrations / any test suite, hitting an endpoint. Do not install the project's Ruby, gems, database or Redis in the sandbox; ask the user to run `sp up` on the host and restart pa.
---

# Heighliner is not available in this session

Projects with a `Kaiserfile`, `Steerfile`, `Heighliner.config` or
`heighliner.config` are run by Heighliner. Their app, database and services
live in Heighliner's docker containers, not in this sandbox. Inside a sandbox,
the `heighliner` command reaches those containers through a **spice** server on
the host.

No spice server was running when this sandbox started. So `heighliner` and
`kaiser` here only print a message and exit 127.

## What to do

1. **Stop and tell the user**, in one line:

   > This project runs under heighliner, but spice wasn't running when this
   > session started. Please run `sp up` on the host and restart pa, then I'll
   > carry on.

2. Carry on with anything that does **not** need the app's runtime: reading
   code, editing, planning, writing tests (without running them).

## What not to do

None of these give you the project's environment, and every "works here" result
would be meaningless:

- installing the project's Ruby or Node (`mise install`), or running
  `bundle install` / `npm install` for it;
- installing Postgres, MySQL or Redis (`pa-apt`), or starting them;
- running `rspec`, `rails`, `rubocop` with the project's gems in this sandbox;
- stubbing out libraries to make something "run" here;
- looking for a docker socket or installing docker.

Once the user has restarted pa with spice up, the full heighliner skill replaces
this one and explains how to start and use the system.
