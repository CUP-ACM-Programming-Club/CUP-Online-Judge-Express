-- 题面翻译（中英对照）：每道题每种语言每个字段一行。
-- 只新增表，不改已有表；可重复执行。
-- source_hash = 翻译时原文字段（problem 表里该字段的原始字符串，按 UTF-8 编码，不做任何规范化）的 sha256 十六进制小写；
-- 原文之后被改过，哈希对不上，译文自动不再展示，等重新翻译。
-- 只有 status = 'published' 且哈希对得上的译文会随题面返回。
CREATE TABLE IF NOT EXISTS problem_i18n (
  problem_id INT NOT NULL,
  lang ENUM('en', 'zh') NOT NULL COMMENT '译文语言',
  field ENUM('title', 'description', 'input', 'output', 'hint') NOT NULL,
  content MEDIUMTEXT NOT NULL COMMENT '译文，格式与原文相同（HTML / Markdown）',
  source_hash CHAR(64) NOT NULL COMMENT '翻译时原文的 sha256',
  status ENUM('published', 'pending', 'rejected') NOT NULL DEFAULT 'pending',
  model VARCHAR(64) NULL COMMENT '生成译文的模型',
  reviewer VARCHAR(48) NULL COMMENT '审核人 user_id',
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (problem_id, lang, field),
  KEY idx_status (status, problem_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
