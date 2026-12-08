# 为 linwe.top 配置 HTTPS（Let's Encrypt）

在**服务器**上按顺序执行即可。前提：域名 linwe.top 已解析到这台服务器的 IP，且当前用 Nginx 反代 80 端口已能正常访问。

---

## 一、安装 Certbot

Ubuntu / Debian：

```bash
sudo apt update
sudo apt install certbot python3-certbot-nginx -y
```

---

## 二、申请证书并自动配置 Nginx

一条命令会完成：申请证书、写入证书路径、改 Nginx 配置（加 443、SSL、并可选把 80 重定向到 HTTPS）：

```bash
sudo certbot --nginx -d linwe.top
```

按提示操作：

1. 输入**邮箱**（用于到期提醒，必填）。
2. 同意服务条款选 **Y**。
3. 是否把 HTTP 重定向到 HTTPS：选 **2（Redirect）**，这样访问 http://linwe.top 会自动跳转到 https://linwe.top。

执行成功后，Certbot 会修改 `/etc/nginx/sites-available/blog`（或你当前用的站点配置），自动加上 443 和证书路径，无需手改 Nginx。

---

## 三、检查是否生效

```bash
sudo nginx -t
sudo systemctl reload nginx
```

浏览器访问：**https://linwe.top**，确认地址栏有锁标、无证书报错。

---

## 四、证书自动续期

Let's Encrypt 证书约 90 天有效。Certbot 会加一个定时任务自动续期，可确认：

```bash
sudo systemctl status certbot.timer
```

若未启用：

```bash
sudo systemctl enable certbot.timer
sudo systemctl start certbot.timer
```

也可手动试一次续期（不会真的续期，只会检查）：

```bash
sudo certbot renew --dry-run
```

---

## 常见问题

**1. 执行 certbot 报错：找不到 Nginx 或无法修改配置**

- 确认 Nginx 已安装且正在运行：`sudo systemctl status nginx`
- 确认站点配置里 `server_name` 为 `linwe.top`，并且 80 端口已监听。

**2. 提示域名解析不到 / 验证失败**

- 在域名服务商处确认 **linwe.top** 的 A 记录指向当前服务器公网 IP。
- 本机 80 端口要对公网开放（防火墙放行 80、443）。

**3. 想手动指定 Nginx 配置**

若不想让 Certbot 自动改配置，可只申请证书：

```bash
sudo certbot certonly --webroot -w /var/www/html -d linwe.top
```

然后在 Nginx 里自己写 `listen 443 ssl` 和 `ssl_certificate`、`ssl_certificate_key`，指向  
`/etc/letsencrypt/live/linwe.top/fullchain.pem` 和 `privkey.pem`。  
一般用 `certbot --nginx` 即可，省事。

---

配置完成后，站点即可用 **https://linwe.top** 访问，浏览器定位（天气）在 HTTPS 下也会正常可用。
