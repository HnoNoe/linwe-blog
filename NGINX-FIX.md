# Nginx 报错修复说明

## 你遇到的错误

- `open() "/etc/nginx/sites-enabled/blog" failed (2: No such file or directory)`  
  表示主配置在引用 `blog` 这个站点，但该文件不存在。

- `cd /path/to/blog` 报错  
  **`/path/to/blog` 是占位符**，要改成你服务器上博客项目的真实路径，例如：`/root/blog`、`/home/你的用户名/blog`。

---

## 方法一：在服务器上直接创建 blog 站点（推荐）

**不依赖项目路径**，在服务器任意目录执行即可。

### 1. 用本地的安装脚本（推荐）

把项目里的 `nginx-install-on-server.sh` 上传到服务器，然后：

```bash
chmod +x nginx-install-on-server.sh
sudo ./nginx-install-on-server.sh
```

脚本会创建 `/etc/nginx/sites-available/blog` 并软链到 `sites-enabled`，然后测试并重载 Nginx。

### 2. 不用脚本，纯手工创建

在服务器上执行：

```bash
sudo nano /etc/nginx/sites-available/blog
```

粘贴下面整段（含 `server { ... }`），保存退出（Ctrl+O 回车，Ctrl+X）：

```nginx
server {
    listen 80 default_server;
    listen [::]:80 default_server;
    server_name _;

    client_max_body_size 120M;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

再执行：

```bash
sudo ln -sf /etc/nginx/sites-available/blog /etc/nginx/sites-enabled/blog
sudo nginx -t
sudo systemctl start nginx
```

如有 `default_server` 冲突，先关掉默认站再测：

```bash
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t && sudo systemctl start nginx
```

---

## 方法二：用项目里的 nginx.conf（项目已在服务器上时）

先确认博客在服务器上的路径，例如：

```bash
# 查找 nginx.conf 在哪
sudo find / -name "nginx.conf" 2>/dev/null | grep -E "blog|node"
# 或你已知路径，例如
ls /root/blog/nginx.conf
```

**把下面的路径换成你的实际路径**，再执行：

```bash
cd /root/blog
sudo cp nginx.conf /etc/nginx/sites-available/blog
sudo ln -sf /etc/nginx/sites-available/blog /etc/nginx/sites-enabled/blog
sudo nginx -t && sudo systemctl start nginx
```

---

## 绑定域名

站点跑起来后，若要绑域名：

```bash
sudo nano /etc/nginx/sites-available/blog
```

把 `server_name _;` 改成你的域名，例如：

```nginx
server_name linwe.top;
```

保存后执行：

```bash
sudo nginx -t && sudo systemctl reload nginx
```
