CREATE TABLE users (
    user_id       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email         TEXT NOT NULL UNIQUE,
    username      TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    display_name  TEXT NOT NULL DEFAULT '',
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE sketches (
    sketch_id        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id          UUID NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    prompt           TEXT NOT NULL,
    mode             TEXT NOT NULL DEFAULT 'prompt_only',
    model            TEXT NOT NULL DEFAULT 'claude-haiku',
    token_usage      INTEGER NOT NULL DEFAULT 0,
    status           TEXT NOT NULL,             -- 'converged' | 'max_loops'
    error            REAL NOT NULL DEFAULT 1.0, -- perceptual error 0-1
    p5_code          TEXT NOT NULL,
    target_image_url TEXT,
    render_image_url TEXT,
    iterations       JSONB,                     -- array of {iteration, code, error, feedback}
    event_log        JSONB,                     -- full SSE event history
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_sketches_user_id_created ON sketches (user_id, created_at DESC);
