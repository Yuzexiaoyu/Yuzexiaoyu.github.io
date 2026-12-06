**当前预加载顺序｜2026-12-06**

[已核实] 网站主页封面 → 工坊主页全部图片 → 优先启动工坊专题视频和音频 → 并行加载工坊其余内容 → 网站其他内容。[E1、E2]

```mermaid
sequenceDiagram
    actor U as 用户
    participant H as 主页
    participant W as 工坊预热队列
    participant C as 共享缓存
    participant N as 网络
    participant O as 其他站点内容
    H->>H: 等当前分组封面完成或失败
    H->>W: 启动工坊优先阶段
    W->>N: 并行加载脚本和目录 JSON
    W->>C: 缓存全部已发布物品数据
    W->>N: 工坊主页 HTML
    N-->>C: 写入 Swup 缓存
    loop 第一批：工坊主页全部图片，最多 6 个任务
        W->>N: 物品卡片图、专题入口图、动态卡片图
        N-->>C: 保存共享图片
    end
    Note over W,N: 全部图片完成或重试失败后，才继续
    W->>N: 读取专题 HTML 中的媒体地址
    N-->>C: 写入 Swup 缓存
    loop 优先启动专题视频和音频
        W->>N: 原生流式请求，选择设备支持的视频版本
        W->>C: 保留播放元素及缓冲数据
    end
    Note over W,N: 请求启动即可继续，不等音视频下载完成
    W->>N: 全部详情 HTML
    N-->>C: 写入 Swup 缓存
    loop 其余工坊资源；最多 6 个任务；可见且在线
        W->>N: 下载资源；失败重试或使用原文件
        N-->>C: 保存结果和共享 Promise
    end
    opt 用户在预热途中或完成后点击
        U->>C: 打开工坊链接
        C-->>U: 复用 HTML、图片及模型；专题媒体接续同一播放元素，边下边播
    end
    W-->>H: 本轮完成
    H->>N: 桌面首页加载另外四张鱼动画帧
    H->>O: 文章、菜单、书架、博客音频依次入队
```

[已核实] 3G 允许预热；同一视频只选设备会播放的版本。后台、离线暂停新任务，导航保留共享资源。[E1、E2、E3]

[已核实] 10 项本地浏览器检查通过；覆盖主页图片优先、专题音视频优先发起、下载未结束时继续加载其余资源并播放、返回后复用原播放元素；桌面和移动端均覆盖 6 个页面、26 项去重工坊媒体资源（含 2 项流式媒体）。首页先请求首张鱼封面，悬停也不提前加载其余四张，工坊预加载成功完成后再请求它们。移动端用例确认实际请求 CDN、不绕回主站，三种地址形式共享 Blob，点击后不重复下载。[E4]

[已核实] 部署脚本同步改写 `workshop-media-base` 与公开目录；共享资源按该基址统一 CDN 请求和缓存键，本地构建仍走本地资源。[E3、E5]

- E1：[首页调度](/D:/Yuzexiaoyu.space/assets/ts/page-preload.ts)
- E2：[工坊全量队列](/D:/Yuzexiaoyu.space/assets/ts/workshop-preload-all.ts)
- E3：[共享资源缓存](/D:/Yuzexiaoyu.space/assets/ts/workshop-resources.ts)
- 流式复用：[原生媒体缓存](/D:/Yuzexiaoyu.space/assets/ts/workshop-streaming.ts)
- E4：[专项检查](/D:/Yuzexiaoyu.space/scripts/verify-workshop-full-preload.cjs)、[执行日志](/D:/Yuzexiaoyu.space/.local/workshop-image-opt/preload-tests.log)
- E5：[部署地址改写](/D:/Yuzexiaoyu.space/scripts/replace-media-links.py)

[未验证] 真机 Safari 与生产端到端导航；本地 CDN 用例通过路由提供测试数据。部署后按项目约定不做人工作业核验。
