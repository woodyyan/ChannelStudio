# 频道上新推送（CloudKit 原生）

## 工作方式
iOS 用户主动打开首页铃铛内的「接收新频道上架通知」后，应用请求系统通知权限，并在当前 iCloud 账号的 public database 保存 `CKQuerySubscription`。仅记录创建时触发。

频道工作室首次从灰度转正式公开、双门公开且 Production 内容回读一致后，才创建 `CD_ChannelAnnouncement`。普通更新、灰度、存量频道不创建；失败会保留待发送标记，再次正式发布可重试。稳定 recordName + create 防止重复通知。实际送达仍受 APNs、网络、权限和 iOS 状态限制。

## 一、CloudKit Dashboard（先 Development）

容器：`iCloud.com.woodystudio.buttonislands`，public database。

1. Schema → Record Types 新建 `CD_ChannelAnnouncement`。
2. 添加字段：

| 字段 | 类型 | 用途 |
| --- | --- | --- |
| CD_audience | String | 目标内容语言分组；**Queryable** 索引 |
| CD_storyId | String | CD_Story 的真实 recordName |
| CD_title | String | 频道标题（通知正文参数） |
| CD_publishedAt | Date/Time (Timestamp) | 上新时间 |

3. 设置安全角色：普通客户端只读；禁止普通用户创建/修改/删除公告，发布工作室现有 Server-to-Server key 有写入权限。公告没有用户个人信息。不要把服务端私钥放进 App。
4. 查看 Xcode App target → Signing & Capabilities：iCloud / CloudKit 和 Push Notifications（仓库已有 entitlement）、Background Modes → Remote notifications。开发签名使用 APNs development；TestFlight/App Store 的签名必须使用 production。
5. 不要取消老版本需要的 CloudKit schema 字段，不要删除公开频道。仅在 Development 测试后部署新 schema 到 Production。

## 二、Development 真机验证

1. 用新 iOS branch 构建真机 App；先把系统或 App 语言设置为日语，使用登录 iCloud 的测试账号，点首页铃铛主动授权。状态显示已订阅。
2. 第二台设备使用**不同 iCloud 账号**及英文 App 语言，开启提醒。再测试中文用户的简/繁互通。
3. 在 Development 的 public database 手动创建一条新公告记录（先确认测试频道及语言包本身为公开可见）：
   - CD_audience = ja-JP
   - CD_storyId = Development 中该日语频道的真实 CD_Story.recordName
   - CD_title = 对应日语频道标题
   - CD_publishedAt = 当前时间
4. 日语设备应收到系统通知，英文设备不应收到。分别测试 App 前台、后台、冷启动，点通知后应拉取新频道并直达聊天。
5. 切换 App 语言重新启动，订阅应更新；再创建一条新的测试记录验证旧语言不再收到。关闭通知后确认 CloudKit 订阅被删除；离线关闭时 UI 提醒待同步及系统设置入口。
6. 若 Development 中没有任何测试订阅，应先建立 schema/索引并真机注册，再创建记录（CloudKit subscription 不会补推历史创建事件）。如果测试未收到，检查实际系统通知权限、iCloud 登录和签名 entitlement。

## 三、Production 放量

确认上述测试通过后：
- 将新 schema 部署到 Production；索引完成后再进行正式测试。
- 将两套代码合并，发布含订阅的 iOS 版本。用户必须安装新版、打开并主动开启提醒后才会成为订阅者。
- 频道工作室 Vercel 环境变量 `CHANNEL_ANNOUNCEMENTS_ENABLED=true`，只在生产端准备好后设置并重新部署。代码默认 false；该开关关闭时发布业务不受影响，不向历史频道回填通知。
- 后续新的非 legacy 频道第一次正式发布，工作室在成功返回时显示公告是否创建。公告创建成功仅代表 CloudKit 接受记录，不是每台设备的送达回执。若提示通知待重试，在修复原因后点击「更新已发布版」；同频道不会重复创建公告。

## 四、语言、边界与回归
- zh-Hans / zh-Hant → zh（与现有中文频道互通规则一致）
- en-US → en-US；ja-JP → ja-JP；ko-KR → ko-KR
- CD_regions 额外可见旁路仅用于阅读，不扩大发送人群，避免打扰不同语言用户。
- CloudKit 订阅属于 iCloud 账号，不是设备 ID；同账号的不同设备使用不同语言或开关可能互相影响。App 前台再核对语言，点击后严格回读真实公告与公开频道。后台系统级展示无法保证在同 iCloud 账号的多语言设备间完全独立。离线关闭需要等删除订阅成功，可在系统设置立即关掉推送。
- 不会在首次启动强制弹窗。任何时点可在 App 内关闭。
- 新增 iOS 单测覆盖语言隔离和公告频道可见性；ChannelStudio `npm run test:announcements` 覆盖首次公开、灰度、更新、通知失败重试、去重、回读不一致与开关；离线测试不发送真实推送。
