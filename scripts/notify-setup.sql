USE chat_db;

INSERT IGNORE INTO users (username, email, password_hash)
VALUES ('system', 'system@chat.local', '$2b$10$kWCnG4ceGPIVrkWvrnA/j1JIrCoWKIA1JHzPtZDRtmcT1Ce5OlKdG');