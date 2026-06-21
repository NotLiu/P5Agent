-- Create "users" table
CREATE TABLE "public"."users" (
  "user_id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "email" text NOT NULL,
  "username" text NOT NULL,
  "password_hash" text NOT NULL,
  "display_name" text NOT NULL DEFAULT '',
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("user_id"),
  CONSTRAINT "users_email_key" UNIQUE ("email"),
  CONSTRAINT "users_username_key" UNIQUE ("username")
);
-- Create "sketches" table
CREATE TABLE "public"."sketches" (
  "sketch_id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "user_id" uuid NOT NULL,
  "prompt" text NOT NULL,
  "mode" text NOT NULL DEFAULT 'prompt_only',
  "model" text NOT NULL DEFAULT 'claude-haiku',
  "token_usage" integer NOT NULL DEFAULT 0,
  "status" text NOT NULL,
  "error" real NOT NULL DEFAULT 1.0,
  "p5_code" text NOT NULL,
  "target_image_url" text NULL,
  "render_image_url" text NULL,
  "iterations" jsonb NULL,
  "event_log" jsonb NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("sketch_id"),
  CONSTRAINT "sketches_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users" ("user_id") ON UPDATE NO ACTION ON DELETE CASCADE
);
-- Create index "idx_sketches_user_id_created" to table: "sketches"
CREATE INDEX "idx_sketches_user_id_created" ON "public"."sketches" ("user_id", "created_at" DESC);
