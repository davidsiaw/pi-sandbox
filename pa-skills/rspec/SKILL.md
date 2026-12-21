---
name: rspec
description: >-
  The owner's rules for RSpec, in every Ruby and Rails project: no let/subject,
  no before/after hooks, no context blocks, no methods or shared examples in
  spec files, helpers in spec/support as setup-and-teardown blocks, and stub a
  private method instead of ENV. READ THIS BEFORE writing, changing or
  reviewing any *_spec.rb file, or adding tests to a Ruby/Rails project, even
  if the project's own specs do it differently. 凡書 rspec，先讀此技。
---

# Writing specs

These rules apply to every `*_spec.rb` in every project. They override the
project's existing habits: if its specs are full of `let` and `context`, your
new examples still follow these rules.

The point of all of them: **each example reads on its own, top to bottom.** You
shouldn't have to scroll up to find out what an example is working with.
Repeating yourself between examples is the accepted cost.

## The rules

- **No `let`, `let!` or `subject`.** Set up what an example needs inside the
  example.
- **No `before`, `after` or `around`**, except for setup that has nothing to do
  with what's being tested, like signing in for an API spec. Global hooks in
  `spec/rails_helper.rb` / `spec/spec_helper.rb` (DatabaseCleaner and the like)
  are that kind and are fine.
- **No `context` blocks.** `describe '#method'`, `describe '.class_method'` and
  `describe 'GET /path'` are fine.
- **No methods, shared contexts or shared examples** in spec files.
- **Helpers go in `spec/support/`.** Prefer a helper that takes a block, sets
  something up, yields, and tears it down, so examples need no hooks.
- **One-off cleanup** goes in an `ensure` inside the example. Temporary folders
  use `Dir.mktmpdir { |dir| ... }`.
- **Don't stub `ENV`.** See below.
- The project's rubocop limits (e.g. `RSpec/ExampleLength`) still apply. If an
  example gets too long, move setup into a `spec/support/` helper; don't
  bring back `let` or hooks.

## What an example looks like

```ruby
describe 'GET /api/v1/tracks' do
  it 'lists audio files with the url they are served at' do
    MediaRoot.with_files('song.flac') do
      get '/api/v1/tracks'

      expect(response.parsed_body['tracks']).to eq [{ 'path' => 'song.flac', 'url' => '/media/song.flac' }]
    end
  end
end
```

The helper behind it, in `spec/support/media_root.rb`:

```ruby
module MediaRoot
  def self.with_files(*paths)
    original = Rails.configuration.x.media_root
    Dir.mktmpdir do |root|
      paths.each { |path| FileUtils.touch(File.join(root, path)) }
      Rails.configuration.x.media_root = root
      yield root
    end
  ensure
    Rails.configuration.x.media_root = original
  end
end
```

Also good for this kind of helper: building small fixture files in code rather
than checking in binary fixtures (`TestZip.write(path, name => content)`), a
throwaway Redis key that is deleted afterwards (`TestRedis.with_key { |redis,
key| }`), or a fake server on localhost (`FakeBot.run(**behaviour) { |bot| }`).

Check that `spec/support/` is actually loaded. Many `rails_helper.rb` files
ship with the line commented out. If it isn't loaded, add:

```ruby
Dir[Rails.root.join('spec/support/**/*.rb')].sort.each { |f| require f }
```

If the project has a list of its support helpers (a table in its docs, say),
add new ones to it.

## ENV

Don't stub `ENV` to test code that reads it. Give the class that reads it a
private method that does nothing but read it:

```ruby
class Uploader
  def bucket
    "uploads-#{env_name}"
  end

  private

  def env_name
    ENV['APP_ENV']
  end
end
```

Every place in that class that needs the variable calls the method, never
`ENV` directly. The spec stubs the method:

```ruby
it 'names the bucket after the environment' do
  uploader = Uploader.new
  allow(uploader).to receive(:env_name).and_return('staging')

  expect(uploader.bucket).to eq 'uploads-staging'
end
```

If the code under test reads `ENV` directly, add the method as part of the
change.

## Existing specs

The rules apply to the examples you write or change. Don't rewrite untouched
examples in a file just because they use `let` or `context`, unless you're
asked to. If you change an example that depends on the file's `let`s or
`before`, rewrite that example to set itself up.
