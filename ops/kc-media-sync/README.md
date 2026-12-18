# 两站（oj / acm）题图与测试数据自动共享

完全在两台服务器上运行，不依赖飞书或 KeyClaw。

1. **缺了就去对方取**：nginx 片段 `nginx-kc-peer-media.*.conf` 装到 `/etc/nginx/nginxconfig.io/kc-peer-media.conf`，
   站点配置里在 `include nginxconfig.io/general.conf;` 之前 `include nginxconfig.io/kc-peer-media.conf;`。
   本机没有的 `/images`、`/upload`、`/staticdata` 下的图片/pdf，到另一台取；对端请求带 `X-KC-Peer-Fetch`，不会互相转发。
2. **自动复制**：`kc-media-sync.js` 由 pm2 常驻（`/opt/kc-media-sync`，进程名 kc-media-sync），每 10 分钟：
   - 题图：写本机清单 `webroot/kc-media-manifest.txt`（nginx 只允许对端 IP 读），读对端清单，本机缺的下载补上；只新增，不覆盖不删除；两边都有但大小不同的只记录。
   - 测试数据（只在 oj/.28 配 `dataSync`，每天 3 点）：用已有的 kc_datasync 钥匙 rsync `--ignore-existing` 双向补 `.in/.out`；`exclude` 里的题（1644）不自动补；内容不同的只记录。
3. **结果**：`<后端目录>/logs/kc-media-sync.json`，日志在 `pm2 logs kc-media-sync`。

撤回：`pm2 delete kc-media-sync && pm2 save`；删掉站点配置里的 include 行后 `nginx -t && nginx -s reload`（.16 上用 `/usr/sbin/nginx -t -c /etc/nginx/nginx.conf`，`kill -HUP <systemd MainPID>`）。
