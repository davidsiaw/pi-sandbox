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

# Specs

Rules for every `*_spec.rb`, every project. Override project habits: specs full of `let`/`context`? New examples still follow these.

Goal: **each example reads alone, top to bottom.** No scrolling up to learn what it works with. Repetition between examples: accepted cost.

## Rules

- **No `let`, `let!`, `subject`.** Set up inside the example.
- **No `before`/`after`/`around`**, except setup unrelated to the thing tested (e.g. sign-in for API spec). Global hooks in `spec/rails_helper.rb` / `spec/spec_helper.rb` (DatabaseCleaner etc.) are that kind: fine.
- **No `context`.** `describe '#method'`, `describe '.class_method'`, `describe 'GET /path'` fine.
- **No methods, shared contexts, shared examples** in spec files.
- **Helpers in `spec/support/`.** Prefer helper taking a block: set up, yield, tear down. Then no hooks.
- **One-off cleanup:** `ensure` inside example. Temp dirs: `Dir.mktmpdir { |dir| ... }`.
- **No stubbing `ENV`.** See below.
- Project rubocop limits (e.g. `RSpec/ExampleLength`) still apply. Too long? Move setup to `spec/support/` helper; never bring back `let`/hooks.

## Example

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

Helper, `spec/support/media_root.rb`:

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

Same pattern good for: fixture files built in code, not binary fixtures checked in (`TestZip.write(path, name => content)`); throwaway Redis key deleted after (`TestRedis.with_key { |redis, key| }`); fake localhost server (`FakeBot.run(**behaviour) { |bot| }`).

Check `spec/support/` actually loaded. Many `rails_helper.rb` ship the line commented out. Not loaded? Add:

```ruby
Dir[Rails.root.join('spec/support/**/*.rb')].sort.each { |f| require f }
```

Project keeps a list of support helpers (e.g. table in docs)? Add new ones.

## ENV

No stubbing `ENV` to test code reading it. Give the reading class a private method that only reads it:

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

Every place in the class needing the var calls the method, never `ENV` direct. Spec stubs the method:

```ruby
it 'names the bucket after the environment' do
  uploader = Uploader.new
  allow(uploader).to receive(:env_name).and_return('staging')

  expect(uploader.bucket).to eq 'uploads-staging'
end
```

Code under test reads `ENV` direct? Add the method as part of the change.

## Existing specs

Rules apply to examples you write or change. Don't rewrite untouched examples for using `let`/`context` unless asked. Change an example that depends on the file's `let`s or `before`? Rewrite it to set itself up.
