require('dotenv').config();
const fsp = require('fs/promises');
const path = require('path');
const mysql = require('mysql2/promise');

(async () => {
  const db = process.env.MYSQL_DB || 'chat_db';
  const c = await mysql.createConnection({
    host: process.env.MYSQL_HOST || '127.0.0.1',
    port: Number(process.env.MYSQL_PORT || 3306),
    user: process.env.MYSQL_USER || 'root',
    password: process.env.MYSQL_PASSWORD || '',
    database: db,
  });

  const has = async (t, col) => {
    const [r] = await c.execute(
      'SELECT COUNT(*) n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=? AND TABLE_NAME=? AND COLUMN_NAME=?',
      [db, t, col]
    );
    return r[0].n > 0;
  };
  const add = async (t, col, ddl) => {
    if (!(await has(t, col))) { await c.query(`ALTER TABLE \`${t}\` ADD COLUMN ${ddl}`); console.log('+', t, col); }
  };

  await add('messages', 'image_url', 'image_url VARCHAR(255) DEFAULT NULL');
  await add('messages', 'deleted', 'deleted TINYINT(1) NOT NULL DEFAULT 0');
  await add('messages', 'edited_at', 'edited_at DATETIME DEFAULT NULL');

  await c.query(`CREATE TABLE IF NOT EXISTS room_members (
    room_id VARCHAR(64) NOT NULL,
    user_id BIGINT UNSIGNED NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (room_id, user_id),
    INDEX idx_user (user_id),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  ) ENGINE=InnoDB`);

  await c.query(`CREATE TABLE IF NOT EXISTS link_previews (
    url_hash CHAR(32) PRIMARY KEY,
    url VARCHAR(1000) NOT NULL,
    title VARCHAR(300) DEFAULT NULL,
    description VARCHAR(600) DEFAULT NULL,
    image VARCHAR(1000) DEFAULT NULL,
    site_name VARCHAR(120) DEFAULT NULL,
    ok TINYINT(1) NOT NULL DEFAULT 1,
    fetched_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  ) ENGINE=InnoDB`);

  const dir = path.join(process.cwd(), 'uploads');
  await fsp.mkdir(dir, { recursive: true });
  console.log('uploads:', dir);
  console.log('✅ Готово');
  await c.end();
})().catch((e) => { console.error(e); process.exit(1); });