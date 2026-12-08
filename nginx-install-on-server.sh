#!/bin/bash
# 在服务器上运行此脚本，创建 Nginx 站点配置并启用（不依赖项目路径）
# 用法：把脚本上传到服务器后 chmod +x nginx-install-on-server.sh && sudo ./nginx-install-on-server.sh
# 脚本会创建 /etc/nginx/sites-available/blog，并软链到 sites-enabled

set -e
SITE_FILE="/etc/nginx/sites-available/blog"

echo "创建 $SITE_FILE ..."
cat > "$SITE_FILE" << 'NGINX_EOF'
server {
    listen 80 default_server;
    listen [::]:80 default_server;
    server_name linwe.top;

    client_max_body_size 120M;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_cache_bypass $http_upgrade;
        proxy_read_timeout 300s;
    }

    location ~* \.(js|css|png|jpg|jpeg|gif|ico|svg|woff2?)$ {
        proxy_pass http://127.0.0.1:3000;
        expires 7d;
        add_header Cache-Control "public, immutable";
    }
}
NGINX_EOF

echo "启用站点..."
ln -sf "$SITE_FILE" /etc/nginx/sites-enabled/blog

# 若主配置里包含的是 sites-enabled/* 且存在 default，可能和 default_server 冲突，先去掉 default
if [ -f /etc/nginx/sites-enabled/default ]; then
  echo "禁用默认站点（避免与 default_server 冲突）..."
  rm -f /etc/nginx/sites-enabled/default
fi

echo "测试 Nginx 配置..."
nginx -t

echo "重载 Nginx..."
systemctl reload nginx

echo "完成。当前已配置域名为 linwe.top，可直接用 http://linwe.top 访问（无需 :3000）"
