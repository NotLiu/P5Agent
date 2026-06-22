-- name: SaveSketch :one
INSERT INTO sketches (
    user_id, prompt, mode, model, token_usage, status,
    error, p5_code, target_image_url, render_image_url,
    iterations, event_log
)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
RETURNING *;

-- name: GetSketchesByUser :many
SELECT * FROM sketches
WHERE user_id = $1
ORDER BY created_at DESC
LIMIT $2 OFFSET $3;

-- name: CountSketchesByUser :one
SELECT count(*) FROM sketches WHERE user_id = $1;

-- name: GetSketch :one
SELECT * FROM sketches
WHERE sketch_id = $1 AND user_id = $2;

-- name: GetSketchPublic :one
SELECT * FROM sketches
WHERE sketch_id = $1;

-- name: DeleteSketch :exec
DELETE FROM sketches
WHERE sketch_id = $1 AND user_id = $2;
