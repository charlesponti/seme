# Homebrew formula for Seme. Lives in a tap (e.g. homebrew-seme), not in homebrew-core.
# Before a release: publish seme-memory to npm, then fill in url + sha256:
#   curl -sL https://registry.npmjs.org/seme-memory/-/seme-memory-<version>.tgz | shasum -a 256
class Seme < Formula
  desc "Local-first memory for AI companions"
  homepage "https://github.com/charlesponti/seme"
  url "https://registry.npmjs.org/seme-memory/-/seme-memory-1.0.0.tgz"
  sha256 "REPLACE_WITH_TARBALL_SHA256"
  license "ISC"

  # Seme needs Node 24 or newer, and Homebrew's node is current.
  depends_on "node"

  def install
    system "npm", "install", *std_npm_args
    bin.install_symlink Dir["#{libexec}/bin/*"]
  end

  test do
    # Doctor fails on a fresh machine with no config, so just check the CLI runs.
    assert_match "local-first memory", shell_output("#{bin}/seme --help")
  end
end
