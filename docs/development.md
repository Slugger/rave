# Development

```bash
cd frontend && bun install && bun run build      # or: bun run dev (hot reload)
cd backend && cargo build --release
STATIC_DIR=../frontend/out IMAP_HOST=mail.example.com SMTP_HOST=mail.example.com \
  ./target/release/rav-email-server

cd frontend && bunx vitest run && bun run lint   # tests and lint
cd backend && cargo test && cargo clippy -- -D warnings
```

Rust (Axum, Tokio, async-imap, Lettre, Tantivy, SQLite) behind a Next.js 16 / React 19 frontend;
one binary serves both. Contributions are welcome: fork, branch, and open a pull request against
`main`.

The Android app lives in [`android/`](../android/README.md) (Kotlin, built with Gradle); its
server side is described in [android.md](android.md). Translations: [translating.md](translating.md).
