# VPS Docker 部署说明

这个项目是纯静态页面，直接用 Nginx 容器托管即可。容器内监听端口固定为 `38417`，这是一个相对冷门的高位端口，冲突概率低。

## 1. 准备

确保 VPS 已安装 Docker。

把当前目录上传到服务器，例如：

```bash
scp -r ./Playground user@your-vps:/srv/blank-query-console
```

## 2. 构建镜像

进入项目目录后执行：

```bash
docker build -t blank-query-console:latest .
```

## 3. 启动容器

```bash
docker run -d \
  --name blank-query-console \
  --restart unless-stopped \
  -p 38417:38417 \
  blank-query-console:latest
```

启动后访问：

```text
http://你的服务器IP:38417
```

## 4. 健康检查

```bash
curl http://127.0.0.1:38417/healthz
```

正常会返回：

```text
ok
```

## 5. 更新发布

每次更新前端文件后，在服务器上执行：

```bash
docker build -t blank-query-console:latest .
docker rm -f blank-query-console
docker run -d \
  --name blank-query-console \
  --restart unless-stopped \
  -p 38417:38417 \
  blank-query-console:latest
```

## 6. 常用命令

查看日志：

```bash
docker logs -f blank-query-console
```

查看运行状态：

```bash
docker ps
```

停止容器：

```bash
docker stop blank-query-console
```

删除容器：

```bash
docker rm -f blank-query-console
```

## 7. 如果你前面有 Nginx / Caddy 反代

如果 VPS 上已经有统一入口，可以只保留容器监听本机 `38417`，然后用反向代理把域名转到这个端口。

Nginx 示例：

```nginx
server {
    listen 80;
    server_name your-domain.com;

    location / {
        proxy_pass http://127.0.0.1:38417;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

## 8. 文件说明

- `Dockerfile`：构建静态站点镜像
- `nginx.conf`：Nginx 服务配置，监听 `38417`
- `index.html` / `styles.css` / `app.js`：页面主体
