# 使用輕量 nginx 作為靜態網站伺服器
FROM nginx:1.27-alpine

# 移除預設首頁
RUN rm -rf /usr/share/nginx/html/*

# 把 demo.html 複製進容器，並改名為 index.html
COPY demo.html /usr/share/nginx/html/index.html

# 自訂 nginx 設定（讓 Cloud Run 用 $PORT 環境變數）
COPY nginx.conf /etc/nginx/templates/default.conf.template

EXPOSE 8080

# nginx 官方 image 會自動把 templates/*.template 渲染成設定檔
CMD ["nginx", "-g", "daemon off;"]
