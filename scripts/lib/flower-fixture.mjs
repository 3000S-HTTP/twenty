// Disposable local fixtures only; never import server/db.js from the repository.
export function flowerFixture(db) {
  db.exec(`
    INSERT OR IGNORE INTO users (id, username, email, password_hash, password_salt, created_at)
      VALUES (1, 'Legacy', 'legacy@example.test', 'fixture', 'fixture', 123),
             (2, 'Friend', 'friend@example.test', 'fixture', 'fixture', 124),
             (3, 'Grower', 'grower@example.test', 'fixture', 'fixture', 125);
    INSERT INTO sessions (token, user_id, created_at, expires_at)
      VALUES ('flower-legacy', 1, 123, 4102444800000), ('flower-grower', 3, 125, 4102444800000);
    INSERT INTO user_flowers
      (user_id, species, color, water_count, last_watered_day, planted_at, bloomed_at, moved_at, created_at, updated_at)
      VALUES (1, 'rose', 'plum', 4, '2026-12-01', 123, NULL, NULL, 123, 124),
             (1, 'tulip', 'sky', 7, '2026-11-30', 100, 110, 120, 100, 120);
    INSERT INTO flower_garden_settings VALUES (1, 'everyone', 120);
    INSERT INTO conversations VALUES (1, 1, 2, 130, 140);
    INSERT INTO messages (id, conversation_id, sender_id, body, created_at)
      VALUES (1, 1, 1, 'unchanged first message', 130), (2, 1, 2, 'unchanged reply', 140);
    UPDATE messages SET reply_to_id = 1 WHERE id = 2;
    INSERT INTO reads VALUES (1, 2, 140);
    INSERT INTO message_attachments (message_id, key, size, created_at) VALUES (2, 'flower-fixture.bin', 4, 140);
    INSERT INTO uploads VALUES ('flower-fixture.bin', 'application/octet-stream', 4, 140, X'010200FF');
  `);
}

export function flowerD1(db) {
  return {
    prepare(sql) {
      const stmt = db.prepare(sql);
      const bind = (...args) => ({
        bind, first: () => stmt.get(...args) ?? null, all: () => ({ results: stmt.all(...args) }),
        run() {
          const { changes, lastInsertRowid } = stmt.run(...args);
          return { meta: { changes, last_row_id: lastInsertRowid } };
        },
      });
      return bind();
    },
    batch(statements) {
      db.exec('BEGIN');
      try {
        const results = statements.map((stmt) => stmt.run());
        db.exec('COMMIT');
        return results;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
  };
}
