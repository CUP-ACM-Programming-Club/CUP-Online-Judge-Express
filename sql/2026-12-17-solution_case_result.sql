-- 每个测试点的判题结果（判题机 v2 的 case_results），用于「去掉样例后的得分」。
-- 只新增表，不改已有表；可重复执行。
CREATE TABLE IF NOT EXISTS solution_case_result (
  solution_id INT NOT NULL PRIMARY KEY,
  cases MEDIUMTEXT NOT NULL COMMENT 'JSON: [[测试点文件名(不含 .in), 判题结果], ...]，按判题顺序',
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
