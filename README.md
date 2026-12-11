# Study Flow

手機優先的溫習網站。前端可部署至 GitHub Pages；帳戶、資料及私人檔案使用
Travel-planner 現有的 Supabase 專案；AI 請求經獨立的 Supabase Edge Function
傳送至 OpenRouter。GitHub／Threads 風格的介面支援深色及淺色。

> **目前狀態（2026-12-10）：**本專案已連結指定 Supabase 專案；三個 revision
> migration 已套用，`revision-ai` 已部署，並已通過真實帳戶登入及交易回滾的
> 權限測試。GitHub Pages 已部署至
> https://tszshingleung.github.io/study-flow/，並已測試真實帳戶登入。
> OpenRouter 對 Gemini 2.5 Flash Lite 和 Gemini 3.8 Flash 的合成圖片測試均
> 回傳 403。現時預設使用 Kimi K3.1 Pro；已用合成資料成功測試圖片分析、
> 短答題生成和 AI 評分。其他題型及真實講義仍需要實際測試。
> 2026-12-11 已新增並部署刪除資料所需的 revision 函式。

## 功能及使用方法

1. 用已確認的 `26206609@life.hkbu.edu.hk` Travel-planner 帳戶登入。
2. 建立課程，設定考試日期及預設題型；之後可在 Edit course 修改。
3. 一次選擇 1–19 份 PDF 或 PNG/JPEG/WebP 圖片；每個新檔案會成為獨立材料。
   選擇已有材料上傳新版本時，每次只能選一份檔案。PowerPoint 請先匯出成 PDF。
   每個檔案最多 15 MiB，每份 PDF 最多 100 頁。
4. 瀏覽器先抽取 PDF 文字，每次最多 10 頁經 Edge Function 送至 OpenRouter
   分析；文字太少、含圖片或偵測到數學符號的頁面自動改用圖片分析。偵測
   不能保證找出所有公式或圖表，抽取文字也可能遺漏內容，務必對照原檔
   檢查草稿；圖片檔一直使用圖片分析。每份文件先處理文字頁，再處理圖片頁，
   顯示草稿時仍以原始頁碼排序。
   上傳前會顯示總頁數及費用提示，確認後先上傳全部檔案，再逐份分析。原檔
   儲存在 Supabase 私人 bucket；AI 草稿按頁儲存。上傳失敗的檔案會列明；
   分析遇錯時會停止餘下分析，已上傳的文件可逐份按 **Resume analysis**
   繼續，已儲存的頁面不會重做。請在整批完成前保持網站開啟；若中途關閉，
   尚未上傳的檔案需要重新選擇。
5. 在 **Review draft** 查看和編輯所有頁面，確認後按 **Activate this version**。
   如果是更新材料，舊版本、原檔和練習紀錄會保留，可按 **View old version**
   查看；新版本的頁面須重新閱讀及標記完成。
6. 已啟用的頁面可按來源／主題排序，或手動加入知識頁。讀完按
   **Mark as reviewed**；只有已啟用及已完成的頁面可出題、提問或安排複習。
   修改英文內容或中文解釋會重設該頁的練習基準；已完成頁面亦會變回未完成。
7. **Practice** 支援四種題型；選擇題和是非題自動批改，長短答由 AI 評分並
   提供中文意見。可在近期紀錄重做錯題。**Ask AI** 可就一頁已完成知識提問；
   問答不會儲存。**Flashcards** 使用頁面標題作提示、內容作答案。
8. 在課程工作區按 **Delete course**，或在材料旁按 **Delete material**。
   確認後會永久刪除該課程或材料的所有相關版本、原始檔案、知識頁和練習／複習
   紀錄，不能復原；刪除課程也會移除手動建立的頁面。刪除前先關閉使用同一帳戶
   的其他分頁，並等待上傳及分析完成。若刪除失敗，部分原檔可能已被移除；
   請重新整理並重試，直到顯示刪除完成。

AI 可能讀錯圖片、產生錯誤題目或評分；請對照原檔檢查。分析頁面、生成題目、
提問及 AI 評分都會傳送內容至 OpenRouter 和選定模型供應商，並可能產生費用；
不要上傳不允許交給這些服務處理的資料。一批最多可能有 1900 頁，逐頁分析會
產生多次付費請求。
失敗重試也可能產生費用。使用前先檢查模型供應商的隱私條款、地區可用性、
OpenRouter 價格和帳戶額度。
此版本沒有自訂伺服器端用量上限；請在 OpenRouter 帳戶設定可用的額度或支出限制，
並保護你的登入帳戶。

## 進度與排程

- 閱讀完成率 = 已完成的現行知識頁數 ÷ 現行知識頁總數，四捨五入至整數。
- 掌握度 = 每個已完成現行頁面的最近一次有效答題分數之平均值；只有至少有
  一次有效答題的頁面才計算，並同時顯示已測量頁數／可測量頁數。沒有結果時
  顯示資料不足。這是估算，不是保證掌握。修改知識內容後，以前的答題仍保留，
  但不計入新的掌握估算。
- 答題分數低於 60% 或抽認卡選 Again，下一次在 1 天後；成功時首次 1 天，
  其後間隔加倍，上限 365 天。抽認卡自評只影響排程，不影響掌握度。
- 每日建議以香港日期計算：未讀頁數平均分配至考試日（包括今天），並列出
  到期或尚未排程的已完成頁面。沒有未來考試日期時列出全部未讀頁面。
  沒有推送通知；需要打開網站查看。AI 答題與抽認卡均可更新複習日期。

## 設定 Supabase

以下為新專案或重設後的設定說明；指定的現有專案已完成步驟 1–3 和 5–7 的
初步部署／權限測試；GitHub Pages 的重新導向網址亦已加入，但密碼重設流程
尚未測試。**不要重複套用 migration。**修改共用專案前，先備份並
檢查 SQL。以下操作不應更改 Travel-planner 的表、Auth 註冊設定或其他使用者。

1. 在 Supabase SQL Editor 檢查 `select to_regclass('public.revision_courses');`。
   若回傳 `null`，先執行
   `supabase/migrations/202612100001_revision_foundation.sql`。若第一階段
   已執行，**不要再次執行**。
2. 在 SQL Editor 檢查並執行一次
   `supabase/migrations/202612100002_revision_study.sql`。它新增 revision
   專用表、私人 storage bucket、RLS 規則及原子版本切換函式；請先檢查此專案
   沒有同名 bucket、表或 policy。如已執行，勿重複執行。
   然後執行 `supabase/migrations/202612100003_revision_page_limit.sql`，將每份
   PDF 的頁數上限提高至 100 頁。
   最後執行 `supabase/migrations/202612110001_revision_delete_data.sql`，新增
   刪除資料所需的原子資料庫函式；此 migration 不會自行刪除資料。
3. 確認指定電郵已有已驗證的 Auth 帳戶。密碼與 Travel-planner 共用；
   重設密碼會同時影響 Travel-planner。
4. 在 Auth → URL Configuration 的 Redirect URLs **新增** GitHub Pages 網址
   和需要的本地網址 `http://localhost:8000/`；不要移除 Travel-planner 的
   既有網址。檢查電郵服務後測試重設密碼。
5. 將 `supabase/functions/revision-ai` 部署至同一 Supabase 專案，例如安裝並
   登入 Supabase CLI 後，在此資料夾執行：

   ```sh
   npm ci
   npx supabase link --project-ref awnitbiiqrbdkuusiofk
   npx supabase functions deploy revision-ai --use-api
   ```

   部署時保留 JWT 驗證。Function 會另外驗證使用者及已確認電郵，並從受 RLS
   保護的資料庫載入已完成、已啟用的頁面。不要使用 service-role key 繞過 RLS。
6. Edge Function 使用既有的 `OPENROUTER_API_KEY` secret。若已設定，無需重設；
   不要把值貼到聊天、前端或 GitHub。預設模型為
   `moonshotai/kimi-k3.1-pro`；如要更換，設定 server-side secret
   `REVISION_OPENROUTER_MODEL` 為 OpenRouter 的模型 ID。所選模型必須支援圖片。
   上游模型可能變更、限制地區或需付款；請先在 OpenRouter 確認。
7. 在測試資料下驗證：指定帳戶可正常讀寫；其他已登入和未登入帳戶不能讀寫
   revision 表、bucket 和 function；未完成或已封存頁面不能用來出題、評分或
   提問。檢查專案中沒有其他 permissive policies 擴大新表的存取範圍。

`config.js` 只包含 Travel-planner 公開的 Supabase URL 及 publishable key。
絕不可把密碼、資料庫密碼、Supabase service-role／secret key 或 OpenRouter
金鑰放在前端或提交至 GitHub。RLS 是資料存取保護；前端的電郵檢查只是介面提示。
共用專案亦有 Travel-planner 的 migration 紀錄，本資料夾只儲存 revision
的 migration。若 CLI 顯示遠端 migration 不在本地，應使用包含完整
Travel-planner 歷史和 revision migration 的工作目錄，先用
`npx supabase db push --remote --dry-run` 核實；不要把舊紀錄標記為 reverted。

## 本地執行與 GitHub Pages

需要 Node.js 18 或以上：

```sh
npm start
```

開啟 `http://localhost:8000/`。ES modules 不應直接以 `file://` 開啟。
建立獨立 GitHub repository，把本資料夾**內的內容**上傳至 repository 根目錄，
在 Settings → Pages 選擇 branch 和 root 發佈。程式使用相對路徑，可在
`https://USERNAME.github.io/REPOSITORY/` 運行。部署後新增完整網址到上述
Supabase redirect allow list。

若 repository 是公開的，原始碼中限制登入用的學校電郵地址亦會公開；確認接受
後才公開 repository。`.env` 和 `node_modules` 不應上傳。

網站需要網絡；Supabase JS 和 PDF.js 從 jsDelivr 載入。此版本不支援離線使用、
直接上傳 PPT/PPTX、多頁批量混合提問或通知。大文件應先分割；資料以每批 200 筆
載入，Supabase API 的最大回傳筆數設定必須至少為 200。分析和練習需要已部署 Function、
有效模型及足夠 OpenRouter 額度。

## 開發檢查

```sh
npm test
npm run check
node --check supabase/functions/revision-ai/index.ts
```

本機單元測試與語法檢查不能代替真實 Supabase migration、RLS、Storage、
Edge Function、OpenRouter、登入、重設密碼與 GitHub Pages 部署測試。
`tests/supabase-integration.sql` 是只建立測試資料並以 transaction 回滾的
遠端資料庫測試；執行前須確認最後的 `rollback` 仍在，並且連結正確專案。
