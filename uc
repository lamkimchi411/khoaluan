<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1060" viewBox="0 0 1600 1060">
  <style>
    text { font-family: Arial, sans-serif; fill: #173b32; }
    .title { font-size: 26px; font-weight: 700; }
    .label { font-size: 16px; font-weight: 600; text-anchor: middle; dominant-baseline: middle; }
    .actor { font-size: 16px; font-weight: 600; text-anchor: middle; }
    .external { font-size: 15px; font-weight: 600; text-anchor: middle; }
    .small { font-size: 13px; fill: #47635b; text-anchor: middle; }
    .line { stroke: #607b73; stroke-width: 1.7; fill: none; }
    .dash { stroke-dasharray: 6 5; }
  </style>
  <defs>
    <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
      <path d="M 0 0 L 10 5 L 0 10 z" fill="#607b73"/>
    </marker>
  </defs>

  <rect width="1600" height="1060" fill="#f7fbf9"/>
  <text x="800" y="42" class="title" text-anchor="middle">Use case — BrandPulse: Hệ thống giám sát thương hiệu</text>

  <!-- System boundary -->
  <rect x="305" y="80" width="990" height="900" rx="16" fill="#ffffff" stroke="#4d7669" stroke-width="2"/>
  <text x="800" y="112" font-size="19" font-weight="700" text-anchor="middle">BRANDPULSE</text>

  <!-- Actors -->
  <g>
    <circle cx="105" cy="166" r="19" fill="#e3f4eb" stroke="#35715c" stroke-width="2"/><path d="M105 185v48m-28-27h56m-28 27l-25 38m25-38l25 38" class="line"/>
    <text x="105" y="297" class="actor">Quản trị viên</text>
    <circle cx="105" cy="428" r="19" fill="#e3f4eb" stroke="#35715c" stroke-width="2"/><path d="M105 447v48m-28-27h56m-28 27l-25 38m25-38l25 38" class="line"/>
    <text x="105" y="559" class="actor">Nhân viên CSKH</text>
    <circle cx="105" cy="685" r="19" fill="#e3f4eb" stroke="#35715c" stroke-width="2"/><path d="M105 704v48m-28-27h56m-28 27l-25 38m25-38l25 38" class="line"/>
    <text x="105" y="816" class="actor">PR Manager</text>
  </g>

  <!-- External systems -->
  <g fill="#eef4ff" stroke="#4b70a8" stroke-width="1.5">
    <rect x="1370" y="128" width="175" height="54" rx="12"/><rect x="1370" y="260" width="175" height="54" rx="12"/>
    <rect x="1370" y="454" width="175" height="54" rx="12"/><rect x="1370" y="620" width="175" height="54" rx="12"/>
    <rect x="1370" y="784" width="175" height="54" rx="12"/>
  </g>
  <text x="1457" y="155" class="external">TikTok công khai</text>
  <text x="1457" y="287" class="external">Facebook Graph API</text>
  <text x="1457" y="481" class="external">OpenAI API</text>
  <text x="1457" y="647" class="external">Email SMTP / Telegram</text>
  <text x="1457" y="811" class="external">Webhook mạng xã hội</text>

  <!-- Use cases -->
  <g fill="#e7f5ed" stroke="#3e8067" stroke-width="1.6">
    <ellipse cx="510" cy="172" rx="150" ry="40"/><ellipse cx="510" cy="282" rx="150" ry="40"/><ellipse cx="510" cy="392" rx="150" ry="40"/><ellipse cx="510" cy="502" rx="150" ry="40"/><ellipse cx="510" cy="612" rx="150" ry="40"/><ellipse cx="510" cy="722" rx="150" ry="40"/><ellipse cx="510" cy="832" rx="150" ry="40"/>
  </g>
  <text x="510" y="162" class="label">Quản lý thương hiệu</text><text x="510" y="182" class="label">từ khóa, ngưỡng, Page ID</text>
  <text x="510" y="282" class="label">Cấu hình kênh cảnh báo</text>
  <text x="510" y="382" class="label">Xem dashboard, lọc</text><text x="510" y="402" class="label">và xem chi tiết dữ liệu</text>
  <text x="510" y="502" class="label">Xuất dữ liệu CSV</text>
  <text x="510" y="602" class="label">Thu thập TikTok</text><text x="510" y="622" class="label">thủ công / theo lịch</text>
  <text x="510" y="712" class="label">Thu thập Facebook</text>
  <text x="510" y="822" class="label">Xem / xoá lịch sử</text><text x="510" y="842" class="label">thu thập</text>

  <g fill="#fff7df" stroke="#b48328" stroke-width="1.6">
    <ellipse cx="805" cy="250" rx="138" ry="42"/><ellipse cx="805" cy="375" rx="138" ry="42"/><ellipse cx="805" cy="500" rx="138" ry="42"/>
  </g>
  <text x="805" y="240" class="label">Phân tích NLP tiếng Việt</text><text x="805" y="260" class="label">cảm xúc, chủ đề, độc hại</text>
  <text x="805" y="365" class="label">Chấm điểm rủi ro</text><text x="805" y="385" class="label">và tạo cảnh báo</text>
  <text x="805" y="500" class="label">Gửi cảnh báo</text>

  <g fill="#f3edff" stroke="#7658a8" stroke-width="1.6">
    <ellipse cx="1085" cy="172" rx="150" ry="40"/><ellipse cx="1085" cy="304" rx="150" ry="40"/><ellipse cx="1085" cy="436" rx="150" ry="40"/><ellipse cx="1085" cy="568" rx="150" ry="40"/><ellipse cx="1085" cy="700" rx="150" ry="40"/><ellipse cx="1085" cy="832" rx="150" ry="40"/>
  </g>
  <text x="1085" y="162" class="label">Xem, phân công và</text><text x="1085" y="182" class="label">theo dõi ticket</text>
  <text x="1085" y="294" class="label">Tạo / chỉnh sửa</text><text x="1085" y="314" class="label">phản hồi đề xuất</text>
  <text x="1085" y="436" class="label">Duyệt phản hồi</text>
  <text x="1085" y="568" class="label">Phát hành phản hồi</text>
  <text x="1085" y="700" class="label">Đóng ticket</text>
  <text x="1085" y="822" class="label">Xem thống kê SLA</text><text x="1085" y="842" class="label">và hiệu quả xử lý</text>

  <!-- Connections from actors -->
  <path d="M145 202 L360 172 M145 224 L360 282 M145 245 L360 392 M145 266 L360 502 M145 276 L360 612 M145 286 L360 722 M145 296 L360 832 M145 278 L935 172 M145 286 L935 832" class="line"/>
  <path d="M145 492 L360 392 M145 504 L935 172 M145 516 L935 304" class="line"/>
  <path d="M145 750 L360 392 M145 763 L935 172 M145 776 L935 304 M145 789 L935 436 M145 802 L935 568 M145 815 L935 700" class="line"/>

  <!-- System process links -->
  <path d="M660 612 L667 270 M660 722 L667 270 M805 292 L805 333 M805 417 L805 458 M943 375 L935 172" class="line dash" marker-end="url(#arrow)"/>
  <text x="711" y="323" class="small">dữ liệu đầu vào</text><text x="835" y="328" class="small">phân tích</text><text x="841" y="454" class="small">kích hoạt</text><text x="894" y="280" class="small">tạo tự động</text>

  <!-- External links -->
  <path d="M1370 155 L660 612 M1370 287 L660 722 M1370 481 L1235 304 M1370 647 L943 500 M1370 811 L1235 568" class="line dash" marker-end="url(#arrow)"/>
  <text x="800" y="1015" class="small">Các đường nét đứt thể hiện luồng tích hợp hoặc tự động hoá.</text>
</svg>
