# رصيد التأخير والأذونات

تطبيق ويب بسيط للمعيدين: Punch In / Punch Out، وحساب سماحية التأخير الشهرية والأذونات.
كل واحد بيدخل برقمه الوظيفي (3 أرقام) ورقم سري (4 أرقام)، والاسم بيتكتب أول مرة بس. كل رقم وظيفي ليه حساب واحد، وكل واحد بيشوف بياناته هو بس.
مجاني تماماً: الاستضافة على GitHub Pages، والبيانات على Firebase (الخطة المجانية Spark).

## الملفات

| الملف | وظيفته |
|---|---|
| `index.html`, `style.css` | الصفحة |
| `app.js` | تسجيل الدخول والحفظ وكل الأزرار |
| `logic.js` | قواعد الحساب (الساعة المرنة وترتيب الخصم) |
| `config.js` | بيانات مشروع Firebase (هتملاها إنت) |
| `sw.js`, `manifest.webmanifest`, `icons/` | علشان الصفحة تتسطب على الموبايل زي التطبيق |
| `firestore.rules` | قواعد الحماية: كل واحد يقرا ويكتب بياناته بس |

## الإعداد (مرة واحدة، حوالي 10 دقايق)

### 1) Firebase
1. ادخل https://console.firebase.google.com بحساب جوجل واعمل **Add project** (مش محتاج Google Analytics).
2. **Build → Authentication → Get started → Sign-in method** وفعّل **Email/Password** (الاختيار الأول بس).
3. **Build → Firestore Database → Create database**. اختار أقرب Location (مثلاً `europe-west`) وابدأ بـ **production mode**.
4. في Firestore افتح تبويب **Rules**، امسح اللي فيه والصق محتوى ملف `firestore.rules`، وبعدين **Publish**.
5. من ⚙️ **Project settings → General → Your apps** دوس على أيقونة الويب `</>`، واكتب أي اسم، ومتعلّمش على Hosting.
6. هيظهرلك `firebaseConfig`. انسخ القيم وحطها في `config.js`.

### 2) GitHub Pages
1. اعمل حساب على https://github.com لو معندكش، وبعدين **New repository** باسم مثلاً `hr-tracker` ويكون **Public**.
2. دوس **uploading an existing file** واسحب كل الملفات (ومعاهم فولدر `icons`)، وبعدين **Commit changes**.
3. **Settings → Pages**: في Source اختار **Deploy from a branch**، والـ Branch `main` وفولدر `/ (root)`، وبعدين **Save**.
4. بعد دقيقة أو اتنين الرابط هيبقى: `https://<اسمك>.github.io/hr-tracker/`

### 3) ربط الاتنين ببعض
في Firebase: **Authentication → Settings → Authorized domains → Add domain**، واكتب `<اسمك>.github.io`.

خلاص! ابعت الرابط للمعيدين.

## على الموبايل
- **أندرويد (Chrome):** هيظهرلك زرار «تثبيت» فوق في الصفحة.
- **آيفون (Safari):** زرار المشاركة ⬆️ ← «إضافة إلى الشاشة الرئيسية».

## لو حد نسي الرقم السري، أو حد سجّل برقم وظيفي مش بتاعه
مفيش استرجاع تلقائي. من Firebase:
1. **Authentication → Users**: امسح المستخدم اللي إيميله `emp<الرقم الوظيفي>@hr-tracker.app` (مثلاً `emp125@hr-tracker.app`).
2. **Firestore → users**: امسح الـ document اللي ليه نفس الـ User UID (جواه `name` و `empId` علشان تتأكد).
بعد كده صاحب الرقم يسجّل من الأول.

## لو عدّلت أي ملف بعد الرفع
غيّر `VERSION` في أول `sw.js` (مثلاً `hr-v2`)، علشان الموبايلات تجيب النسخة الجديدة.
