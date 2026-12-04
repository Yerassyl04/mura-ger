/*
 * MURA — интерфейс тілі: KZ (негізгі), EN, RU.
 *
 * Бет қазақша құрылады. Бұл файл беттегі мәтінді (және placeholder, aria-label, title)
 * сөздік бойынша аударады: дәл сәйкес мәтін (DICT), сандары бар үлгілер (PATTERNS) және
 * белгілі бір блоктардың ішіндегі сөз тіркестері (FRAGMENTS). MutationObserver жаңа мәтінді
 * бірден аударады, сондықтан app.js-ті өзгертудің қажеті жоқ.
 * Жәдігерлер мен күйлердің сипаттамасы, атаулары, адам есімдері аударылмайды: сол күйі қалады.
 * Таңдалған тіл localStorage-да сақталады.
 */
(function () {
  "use strict";

  const LANGS = [
    { id: "en", label: "EN", html: "en" },
    { id: "kk", label: "KZ", html: "kk" },
    { id: "ru", label: "RU", html: "ru" }
  ];
  const KEY = "mura-lang";

  // [қазақша, English, Русский]
  const ROWS = [
    // ---- Тақырып, навигация, төменгі бөлік
    ["MURA — қазақ мәдениетінің цифрлық коллекциясы", "MURA — a digital collection of Kazakh culture", "MURA — цифровая коллекция казахской культуры"],
    ["Негізгі мазмұнға өту", "Skip to main content", "Перейти к основному содержанию"],
    ["MURA — басты бет", "MURA — home", "MURA — главная"],
    ["Негізгі навигация", "Main navigation", "Основная навигация"],
    ["Төменгі навигация", "Footer navigation", "Нижняя навигация"],
    ["Ұлттық киімдер", "National clothing", "Национальная одежда"],
    ["Ән-күй", "Songs & kuis", "Песни и кюи"],
    ["Жоба туралы", "About", "О проекте"],
    ["Таңдаулылар", "Favorites", "Избранное"],
    ["Ұлттық киімдерден іздеу", "Search national clothing", "Поиск по национальной одежде"],
    ["Мәзірді ашу", "Open menu", "Открыть меню"],
    ["Мәзірді жабу", "Close menu", "Закрыть меню"],
    ["Тіл", "Language", "Язык"],
    ["Қазақ мәдениетінің цифрлық коллекциясы: ұлттық киім және ән-күй.", "A digital collection of Kazakh culture: national clothing, songs and kuis.", "Цифровая коллекция казахской культуры: национальная одежда, песни и кюи."],
    ["© 2026 MURA. Мәтіндер танымдық мақсатта дайындалған; әр бетте дереккөздер көрсетілген.", "© 2026 MURA. Texts are for educational purposes; sources are listed on every page.", "© 2026 MURA. Тексты подготовлены в познавательных целях; источники указаны на каждой странице."],
    ["Жабу", "Close", "Закрыть"],
    ["Жол", "Breadcrumbs", "Навигационная цепочка"],
    ["Басты бет", "Home", "Главная"],
    ["Сервер қолжетімсіз", "Server unavailable", "Сервер недоступен"],
    ["Деректер жүктелмеді. Сайтты", "Data failed to load. Start the site with", "Данные не загрузились. Запустите сайт командой"],
    ["командасымен іске қосып, http://localhost:8000 мекенжайын ашыңыз.", "and open http://localhost:8000.", "и откройте http://localhost:8000."],
    ["Бет табылмады", "Page not found", "Страница не найдена"],
    ["Сілтеме қате болуы мүмкін.", "The link may be wrong.", "Возможно, ссылка неверна."],
    ["Басты бетке оралу", "Back to home", "Вернуться на главную"],
    ["Жүктелуде…", "Loading…", "Загрузка…"],

    // ---- Басты бет
    ["Киіз үйдің алдында ұлттық киім киген қазақ отбасы, тау етегіндегі жайлау", "A Kazakh family in national clothing in front of a yurt, a summer pasture at the foot of the mountains", "Казахская семья в национальной одежде у юрты, джайляу у подножия гор"],
    ["Әр жәдігердің айтар тарихы бар!", "Every artifact has a story to tell!", "У каждого экспоната есть своя история!"],
    ["Мұра — өткеннің үні, ұрпақтың рухани қазынасы. Ол ата-бабамыздан жеткен сөз бен өнер, салт пен дәстүр, әр оюға өрілген тарих. Мұраны танып-білу өз тамырымызға үңілу.",
      "Heritage is the voice of the past and the spiritual treasure of generations: the words and art, customs and traditions passed down from our ancestors, the history woven into every ornament. To know our heritage is to look into our own roots.",
      "Наследие — голос прошлого и духовное богатство поколений: слово и искусство, обычаи и традиции, доставшиеся от предков, история, вплетённая в каждый орнамент. Познавать наследие — значит обращаться к своим корням."],
    ["Ән-күй тыңдау", "Listen to songs & kuis", "Слушать песни и кюи"],
    ["Бет бөлімдері", "Page sections", "Разделы страницы"],
    ["Жәдігерлерден іздеу", "Search artifacts", "Поиск экспонатов"],
    ["Киіп көру", "Try on", "Примерка"],
    ["Мәдениет бағыттары", "Culture sections", "Направления культуры"],
    ["Қазақстан мұражайларындағы жәдігерлерді іздеңіз", "Search artifacts from Kazakhstan's museums", "Ищите экспонаты музеев Казахстана"],
    ["Санат", "Category", "Категория"],
    ["Барлық санат", "All categories", "Все категории"],
    ["Атауы, матасы, мұражайы…", "Name, fabric, museum…", "Название, ткань, музей…"],
    ["Іздеу сөзі", "Search term", "Поисковый запрос"],
    ["Іздеу", "Search", "Поиск"],
    ["Жиі ізделетін:", "Popular searches:", "Часто ищут:"],
    ["Мұражайлардан", "From the museums", "Из музеев"],
    ["Жақында", "Coming soon", "Скоро"],
    ["Виртуалды киіп көру", "Virtual try-on", "Виртуальная примерка"],
    ["«Ұлттық киімдер» бөлімінде жәдігердің картасын ашып, оны виртуалды түрде киіп көре аласыз. Мүмкіндік әзірленуде.",
      "Open an artifact's page in \"National clothing\" to try it on virtually. This feature is in development.",
      "Откройте карточку экспоната в разделе «Национальная одежда», чтобы примерить его виртуально. Функция в разработке."],
    ["Ұлттық киімдерге өту", "Go to national clothing", "Перейти к национальной одежде"],
    ["Платформаның болашағы", "The platform's future", "Будущее платформы"],
    ["MURA кезең-кезеңімен кеңейеді. Қазір ұлттық киім және ән-күй бағыттары ашық. Келесі кезеңдерде зергерлік өнер, ою-өрнек және ұлттық ойындар бағыттары қосылады.",
      "MURA grows step by step. National clothing and songs & kuis are open now. Jewelry, ornament and national games come next.",
      "MURA расширяется поэтапно. Сейчас открыты национальная одежда и песни с кюями. Далее появятся ювелирное искусство, орнамент и национальные игры."],
    ["Ашық", "Open", "Открыто"],
    ["Фото жоқ", "No photo", "Нет фото"],
    ["Толығырақ", "Details", "Подробнее"],

    // ---- Бөлімдер (data/sections.json)
    ["Ұлттық киім", "National clothing", "Национальная одежда"],
    ["Қазақстан мұражайларында сақталған ұлттық киімнің түпнұсқа жәдігерлері.", "Original national clothing artifacts kept in Kazakhstan's museums.", "Подлинные экспонаты национальной одежды из музеев Казахстана."],
    ["Қазақтың ән және күй мұрасы, оның тарихы мен орындаушылық дәстүрі.", "The Kazakh heritage of songs and kuis, its history and performing tradition.", "Казахское песенное и кюйное наследие, его история и исполнительская традиция."],
    ["Зергерлік өнер", "Jewelry", "Ювелирное искусство"],
    ["Қазақ зергерлерінің дәстүрлі шеберлігі мен сәндік әшекей бұйымдары.", "The traditional craft of Kazakh jewelers and their decorative pieces.", "Традиционное мастерство казахских ювелиров и украшения."],
    ["Ою-өрнек", "Ornament", "Орнамент"],
    ["Қазақ ою-өрнегінің түрлері, құрылымы және символдық мағынасы.", "Types of Kazakh ornament, their structure and symbolic meaning.", "Виды казахского орнамента, его строение и символика."],
    ["Ойындар", "Games", "Игры"],
    ["Қазақтың ұлттық ойындары, олардың ережелері мен тәрбиелік мәні.", "Kazakh national games, their rules and educational value.", "Казахские национальные игры, их правила и воспитательное значение."],

    // ---- Коллекция
    ["Дереккөз:", "Source:", "Источник:"],
    ["— Қазақстан музейлерінің мемлекеттік каталогы. Жәдігерлердің фотолары, сипаттамалары мен деректері музейдің рұқсатымен осы порталдан алынды.",
      "— the state catalog of Kazakhstan's museums. Photos, descriptions and data are taken from this portal with the museums' permission.",
      "— государственный каталог музеев Казахстана. Фотографии, описания и данные взяты с этого портала с разрешения музеев."],
    ["Іздеу: кимешек, барқыт, XIX ғ…", "Search: kimeshek, velvet, 19th c…", "Поиск: кимешек, бархат, XIX в…"],
    ["Іздеуді тазалау", "Clear search", "Очистить поиск"],
    ["Киім түрі", "Clothing type", "Тип одежды"],
    ["Барлық киім түрі", "All clothing types", "Все типы одежды"],
    ["Мұражай", "Museum", "Музей"],
    ["Барлық мұражай", "All museums", "Все музеи"],
    ["Санат бойынша сүзгі", "Filter by category", "Фильтр по категории"],
    ["Барлығы", "All", "Все"],
    ["★ Тек таңдаулылар", "★ Favorites only", "★ Только избранное"],
    ["Таңдаулылар әзірге бос", "No favorites yet", "В избранном пока пусто"],
    ["Ештеңе табылмады", "Nothing found", "Ничего не найдено"],
    ["Жәдігер карточкасындағы бетбелгі белгісін басып, ұнағандарын сақтаңыз.", "Tap the bookmark icon on an artifact card to save it.", "Нажмите значок закладки на карточке, чтобы сохранить экспонат."],
    ["Басқа сөзбен іздеп көріңіз немесе сүзгіні тазалаңыз.", "Try another word or clear the filters.", "Попробуйте другое слово или сбросьте фильтры."],
    ["Сүзгіні тазалау", "Clear filters", "Сбросить фильтры"],
    ["Сырт киім", "Outerwear", "Верхняя одежда"],
    ["Негізгі киім", "Main garments", "Основная одежда"],
    ["Бас киім", "Headwear", "Головные уборы"],
    ["Аяқ киім", "Footwear", "Обувь"],
    ["Белбеу", "Belts", "Пояса"],

    // ---- Жәдігер беті
    ["Фотоны үлкейту", "Enlarge photo", "Увеличить фото"],
    ["Фото:", "Photo:", "Фото:"],
    ["Кезеңі", "Period", "Период"],
    ["Материалы", "Material", "Материал"],
    ["Техникасы", "Technique", "Техника"],
    ["Өлшемі", "Size", "Размер"],
    ["Түгендеу №", "Inventory no.", "Инв. №"],
    ["e-museum.kz-те ашу", "Open on e-museum.kz", "Открыть на e-museum.kz"],
    ["Фото жүктеу", "Upload photo", "Загрузить фото"],
    ["Мүмкіндік әзірленуде.", "This feature is in development.", "Функция в разработке."],
    // ---- Виртуалды киіп көру (js/tryon-studio.js)
    ["Фото арқылы", "With a photo", "По фото"],
    ["Камера арқылы", "With the camera", "Через камеру"],
    ["Киіп көру сахнасы", "Try-on stage", "Сцена примерки"],
    ["Фотоны осында сүйреп әкеліңіз немесе «Фото жүктеу» батырмасын басыңыз", "Drag a photo here or press “Upload photo”", "Перетащите фото сюда или нажмите «Загрузить фото»"],
    ["Камераға қарап тұрыңыз: киім денеңізге өзі ілесіп отырады.", "Stand facing the camera: the garment will follow you.", "Встаньте перед камерой: одежда будет следовать за вами."],
    ["Камераны қосу", "Turn on camera", "Включить камеру"],
    ["Камераны өшіру", "Turn off camera", "Выключить камеру"],
    ["Киімнің көрінісі", "Garment view", "Вид одежды"],
    ["Бұрышы", "Angle", "Наклон"],
    ["Мөлдірлігі", "Opacity", "Непрозрачность"],
    ["Автоматты орналастыру", "Auto-fit", "Автоподгонка"],
    ["Бастапқы қалпы", "Reset", "Сбросить"],
    ["Суретті сақтау", "Save image", "Сохранить снимок"],
    ["Басқа фото", "Another photo", "Другое фото"],
    ["Киімді жылжыту үшін сүйреңіз, өлшемін өзгерту үшін тышқан дөңгелегін айналдырыңыз.", "Drag to move the garment; use the mouse wheel or two fingers to resize.", "Перетаскивайте одежду; размер меняйте колёсиком мыши или двумя пальцами."],
    ["Фото мен бейне тек сіздің браузеріңізде өңделеді, серверге жіберілмейді.", "Your photo and video are processed only in your browser and are never sent to a server.", "Фото и видео обрабатываются только в вашем браузере и не отправляются на сервер."],
    ["Дене нүктелері анықталуда…", "Detecting body position…", "Определяем положение тела…"],
    ["Киім денеге орналастырылды. Қажет болса, сүйреп түзетіңіз.", "The garment has been fitted. Drag to adjust if needed.", "Одежда подогнана. При необходимости поправьте перетаскиванием."],
    ["Адам табылмады: киімді қолмен орналастырыңыз.", "No person found: place the garment by hand.", "Человек не найден: разместите одежду вручную."],
    ["Модель жүктелмеді: киімді қолмен орналастырыңыз.", "The model failed to load: place the garment by hand.", "Модель не загрузилась: разместите одежду вручную."],
    ["Камера қолжетімсіз немесе рұқсат берілмеді.", "The camera is unavailable or access was denied.", "Камера недоступна или доступ запрещён."],
    ["Киім бейнесі жүктелмеді.", "The garment image failed to load.", "Изображение одежды не загрузилось."],
    ["Фото ашылмады.", "The photo could not be opened.", "Не удалось открыть фото."],
    ["Бұл фото үшін киіп көру бейнесі әлі дайын емес.", "The try-on image for this photo is not ready yet.", "Изображение для примерки по этому фото ещё не готово."],
    ["ЖИ арқылы киіп көру", "AI try-on", "ИИ-примерка"],
    ["Қабаттастыруға оралу", "Back to overlay", "Вернуться к наложению"],
    ["«ЖИ арқылы киіп көру» батырмасын басқанда ғана фото MURA серверінің өз ЖИ движогына жіберіледі, басқа сервистерге берілмейді және сақталмайды. Нәтиже (1728 px-тен үлкен) 2–3 минутта дайын болады.",
      "Only when you press “AI try-on” is your photo sent to MURA's own AI engine; it is not shared with other services or stored. The result (over 1728 px) takes 2–3 minutes.",
      "Только при нажатии «ИИ-примерка» фото отправляется на собственный ИИ-движок MURA, не передаётся другим сервисам и не хранится. Результат (больше 1728 px) — через 2–3 минуты."],
    ["Суретке түсіру", "Take a photo", "Сделать снимок"],
    ["Нәтижені жүктеу", "Download result", "Скачать результат"],
    ["ЖИ нәтижесі дайындалуда", "AI result in progress", "ИИ готовит результат"],
    ["Кейін", "After", "После"],
    ["Дейін", "Before", "До"],
    ["Дейін / Кейін", "Before / After", "До / После"],
    ["Нәтиже серверде сақталмаған: қайта жасап көріңіз.", "The result is no longer on the server: please try again.", "Результат больше не хранится на сервере: попробуйте ещё раз."],
    ["Фотода бет пен дене (аяқ киім үшін — табан) толық көрінуі керек: басқа фото таңдаңыз.", "The face and body (for footwear, the feet) must be fully visible: choose another photo.", "На фото должны быть полностью видны лицо и тело (для обуви — стопы): выберите другое фото."],
    ["Дайын! Бұл — ЖИ жасаған сурет: киім пішіні мен өрнегі түпнұсқадан сәл өзгеше болуы мүмкін.", "Done! This image is AI-generated: the garment's shape and ornament may differ slightly from the original.", "Готово! Это изображение создано ИИ: форма и орнамент могут немного отличаться от оригинала."],
    ["Сұраныс тым көп: біраз күтіп, қайталап көріңіз.", "Too many requests: please wait a little and try again.", "Слишком много запросов: подождите и попробуйте снова."],
    ["ЖИ сервері қазір қолжетімсіз: жылдам қабаттастыруды пайдаланыңыз.", "The AI server is unavailable right now: use the quick overlay.", "ИИ-сервер сейчас недоступен: используйте быстрое наложение."],
    ["Сипаттамасы", "Description", "Описание"],
    ["Дереккөз", "Source", "Источник"],
    ["Сақталған", "Saved", "Сохранено"],
    ["Таңдаулыларға сақтау", "Save to favorites", "В избранное"],

    // ---- Ән-күй
    ["Қазақтың ән және күй мұрасы: шығарманың авторы, кезеңі, аймағы және тарихы.", "The Kazakh heritage of songs and kuis: each piece's author, period, region and history.", "Казахское наследие песен и кюев: автор, эпоха, регион и история каждого произведения."],
    ["Іздеу: Құрманғазы, шертпе, Сарыарқа…", "Search: Kurmangazy, shertpe, Saryarka…", "Поиск: Курмангазы, шертпе, Сарыарка…"],
    ["Ән-күйден іздеу", "Search songs & kuis", "Поиск по песням и кюям"],
    ["Авторы", "Author", "Автор"],
    ["Барлық автор", "All authors", "Все авторы"],
    ["Аймағы", "Region", "Регион"],
    ["Барлық аймақ", "All regions", "Все регионы"],
    ["Түрі бойынша сүзгі", "Filter by type", "Фильтр по типу"],
    ["Түрі", "Type", "Тип"],
    ["Күй", "Kui", "Кюй"],
    ["Ән", "Song", "Песня"],
    ["Аймақтар картасы және уақыт сызығы", "Region map and timeline", "Карта регионов и шкала времени"],
    ["Карта жүктелуде…", "Loading map…", "Загрузка карты…"],
    ["Карта жүктелмеді.", "The map failed to load.", "Карта не загрузилась."],
    ["Қазақстан аймақтары", "Regions of Kazakhstan", "Регионы Казахстана"],
    ["Жазылған жылы", "Recording year", "Год записи"],
    ["Басталу жылы", "Start year", "Начальный год"],
    ["Аяқталу жылы", "End year", "Конечный год"],
    ["Барлық уақыт", "All time", "Всё время"],
    ["Аудио жазбалар:", "Audio recordings:", "Аудиозаписи:"],
    [", Қазақ телевизиясы мен радиосының алтын қоры.", ", the golden archive of Kazakh television and radio.", ", золотой фонд казахского телевидения и радио."],
    ["Деректер жүктелмеді. Серверді тексеріңіз.", "Data failed to load. Check the server.", "Данные не загрузились. Проверьте сервер."],
    ["Батыс Қазақстан", "West Kazakhstan", "Западный Казахстан"],
    ["Солтүстік Қазақстан", "North Kazakhstan", "Северный Казахстан"],
    ["Орталық Қазақстан", "Central Kazakhstan", "Центральный Казахстан"],
    ["Шығыс Қазақстан", "East Kazakhstan", "Восточный Казахстан"],
    ["Оңтүстік Қазақстан", "South Kazakhstan", "Южный Казахстан"],
    ["Батыс", "West", "Запад"],
    ["Солтүстік", "North", "Север"],
    ["Орталық", "Center", "Центр"],
    ["Шығыс", "East", "Восток"],
    ["Оңтүстік", "South", "Юг"],
    ["Халық күйі", "Folk kui", "Народный кюй"],
    ["Халық әні", "Folk song", "Народная песня"],
    ["домбыра", "dombra", "домбра"],
    ["қобыз", "kobyz", "кобыз"],
    ["сыбызғы", "sybyzgy", "сыбызгы"],
    ["Аудионы ойнату мүмкін болмады", "Could not play the audio", "Не удалось воспроизвести аудио"],
    ["Аудио файл табылмады", "Audio file not found", "Аудиофайл не найден"],

    // ---- Тыңдап тану
    ["Тыңдап тану", "Listen & identify", "Распознать на слух"],
    ["Күй ойнап тұрса, тыңдап атауын табамын", "If a kui is playing, I'll listen and name it", "Если играет кюй, я послушаю и назову его"],
    ["Күй ойнап тұрған жерде (колонка, теледидар, телефон) батырманы басыңыз: 13 секундқа дейін тыңдаймын. Жазба серверге жіберілмейді, браузер тек дыбыстың саусақ ізін есептейді.",
      "Press the button where a kui is playing (speaker, TV, phone): I listen for up to 13 seconds. The recording is not sent to the server; the browser only computes the sound's fingerprint.",
      "Нажмите кнопку там, где звучит кюй (колонка, телевизор, телефон): слушаю до 13 секунд. Запись не отправляется на сервер, браузер вычисляет только отпечаток звука."],
    ["● Тыңдауды бастау", "● Start listening", "● Начать слушать"],
    ["● Қайта тыңдау", "● Listen again", "● Слушать снова"],
    ["■ Тоқтату", "■ Stop", "■ Стоп"],
    ["Тыңдап тұрмын…", "Listening…", "Слушаю…"],
    ["Табылды:", "Found:", "Найдено:"],
    ["Жазбадағы орны", "Position in the recording", "Место в записи"],
    ["Сенімді табылмады. Мүмкін, мына жазбалардың бірі:", "No confident match. It may be one of these:", "Уверенного совпадения нет. Возможно, это одна из записей:"],
    ["Табылмады. Бұл күй жинақта болмауы мүмкін немесе шу көп. Дыбыс көзіне жақындап, қайталап көріңіз.",
      "Not found. This kui may not be in the collection, or there is too much noise. Move closer to the sound and try again.",
      "Не найдено. Этого кюя может не быть в коллекции, или слишком шумно. Подойдите ближе к источнику звука и попробуйте снова."],
    ["Тым қысқа жазба. Кемінде 3 секунд тыңдатыңыз.", "The recording is too short. Let me listen for at least 3 seconds.", "Слишком короткая запись. Дайте послушать хотя бы 3 секунды."],
    ["«Тыңдап тану» индексі әлі жасалмаған.", "The identification index has not been built yet.", "Индекс распознавания ещё не создан."],
    ["Сервер жауап бермеді. Серверді тексеріңіз.", "The server did not respond. Check the server.", "Сервер не ответил. Проверьте сервер."],
    ["Микрофон тек https немесе localhost арқылы ашылғанда жұмыс істейді.", "The microphone works only over https or on localhost.", "Микрофон работает только по https или на localhost."],
    ["Микрофонға рұқсат берілмеді. Браузердің мекенжай жолағынан рұқсат беріңіз.", "Microphone access was denied. Allow it from the browser's address bar.", "Доступ к микрофону запрещён. Разрешите его в адресной строке браузера."],
    ["Микрофон табылмады немесе қосылмады.", "No microphone found, or it could not be turned on.", "Микрофон не найден или не включился."],
    ["Дыбысының ұқсастығы", "Sound similarity", "Сходство звучания"],

    // ---- ЖИ көмекшісі
    ["ЖИ көмекшісі", "AI assistant", "ИИ-помощник"],
    ["MURA көмекшісі", "MURA assistant", "Помощник MURA"],
    ["ЖИ", "AI", "ИИ"],
    ["Дереккөздер: MURA коллекциясы, e-museum.kz, Altyn Qor, e-history.kz, Уикипедия және интернет", "Sources: the MURA collection, e-museum.kz, Altyn Qor, e-history.kz, Wikipedia and the web", "Источники: коллекция MURA, e-museum.kz, Altyn Qor, e-history.kz, Википедия и интернет"],
    ["Сұрағыңызды жазыңыз…", "Type your question…", "Напишите вопрос…"],
    ["Сұрақ", "Question", "Вопрос"],
    ["Жіберу", "Send", "Отправить"],
    ["ЖИ қателесуі мүмкін: дереккөздерді тексеріңіз. Әңгіме сақталмайды.", "AI can make mistakes: check the sources. The conversation is not stored.", "ИИ может ошибаться: проверяйте источники. Разговор не сохраняется."],
    ["Сәлем! Ұлттық киім, күй мен ән, қазақ мәдениеті туралы сұраңыз. Жауапқа тексерілген дереккөздердің сілтемесін қосамын.",
      "Hello! Ask about national clothing, kuis and songs, or Kazakh culture. I add links to verified sources to every answer.",
      "Здравствуйте! Спрашивайте о национальной одежде, кюях и песнях, казахской культуре. К ответам я добавляю ссылки на проверенные источники."],
    ["Бұл жәдігер туралы айтып бер", "Tell me about this artifact", "Расскажи об этом экспонате"],
    ["Мұны кім, қай кезде киген?", "Who wore it and when?", "Кто и когда это носил?"],
    ["Бұл киім неден тігілген?", "What is it made of?", "Из чего это сшито?"],
    ["Бұл күйдің тарихы қандай?", "What is the history of this kui?", "Какова история этого кюя?"],
    ["Бұл күйдің авторы кім?", "Who composed this kui?", "Кто автор этого кюя?"],
    ["Сәукеле деген не?", "What is a saukele?", "Что такое саукеле?"],
    ["Шапанды кім, қашан киген?", "Who wore the shapan, and when?", "Кто и когда носил шапан?"],
    ["Құрманғазы кім?", "Who was Kurmangazy?", "Кто такой Курмангазы?"],
    ["Сайтта не істеуге болады?", "What can I do on this site?", "Что можно делать на сайте?"],
    ["Іздеп жатырмын…", "Searching…", "Ищу…"],
    ["Дереккөздер", "Sources", "Источники"],
    ["ЖИ әзірге қосылмаған (серверде API кілті жоқ). Тексерілген дереккөздерден табылғаны:", "The AI is not connected yet (no API key on the server). Found in verified sources:", "ИИ пока не подключён (на сервере нет API-ключа). Найдено в проверенных источниках:"],
    ["ЖИ әзірге қосылмаған (серверде API кілті жоқ), дереккөз де табылмады.", "The AI is not connected yet (no API key on the server), and no sources were found.", "ИИ пока не подключён (на сервере нет API-ключа), источники тоже не найдены."],
    ["Сұраныс тым көп. Бір минуттан кейін қайталаңыз.", "Too many requests. Try again in a minute.", "Слишком много запросов. Повторите через минуту."],
    ["Жауап алу мүмкін болмады. Кейінірек қайталаңыз.", "Could not get an answer. Try again later.", "Не удалось получить ответ. Повторите позже."],

    // ---- Шығарма беті
    ["Бұл шығарманың аудио жазбасы әлі қосылмаған.", "No audio recording has been added for this piece yet.", "Аудиозапись этого произведения пока не добавлена."],
    ["Дереккөз әлі көрсетілмеген.", "No source given yet.", "Источник пока не указан."],
    ["Кезеңі", "Period", "Период"],
    ["Аспабы", "Instrument", "Инструмент"],
    ["Орындаушы", "Performer", "Исполнитель"],
    ["Шығарма туралы", "About the piece", "О произведении"],
    ["Барлық ән-күй", "All songs & kuis", "Все песни и кюи"],
    ["Дыбысы бойынша", "By sound", "По звучанию"],
    ["Ұқсас күйлер", "Similar kuis", "Похожие кюи"],
    ["Тембр, лад және ырғақ бойынша салыстырылды. Пайыз — дыбысының ұқсастығы.", "Compared by timbre, mode and rhythm. The percentage is sound similarity.", "Сравнение по тембру, ладу и ритму. Процент — сходство звучания."],

    // ---- Жоба туралы
    ["«Мұра» — ата-бабадан қалған асыл қазына. MURA платформасы қазақ мәдениетін жастарға түсінікті, заманауи әрі сенімді түрде жеткізуді мақсат етеді.",
      "\"Mura\" means heritage, the precious treasure left by our ancestors. MURA aims to bring Kazakh culture to young people in a clear, modern and trustworthy way.",
      "«Мұра» — бесценное наследие предков. Платформа MURA стремится донести казахскую культуру до молодёжи понятно, современно и достоверно."],
    ["Мақсаты", "Goal", "Цель"],
    ["Ұлттық мұраны мұражай сөресінен шығарып, кез келген құрылғыда қолжетімді ету: әр нысанның тарихы, мағынасы және бүгінгі өмірдегі орны.",
      "To take national heritage off the museum shelf and make it available on any device: each object's history, meaning and place in life today.",
      "Вынести национальное наследие с музейной полки и сделать его доступным на любом устройстве: история, смысл и место каждого предмета в сегодняшней жизни."],
    ["Сенімділік", "Reliability", "Достоверность"],
    ["Коллекциядағы барлық жәдігер — Қазақстан мұражайларында сақталған түпнұсқалар. Фотолар мен сипаттамалар e-museum.kz порталынан музейдің рұқсатымен алынды.",
      "Every artifact in the collection is an original kept in a Kazakhstan museum. Photos and descriptions come from the e-museum.kz portal with the museums' permission.",
      "Все экспонаты коллекции — подлинники из музеев Казахстана. Фотографии и описания взяты с портала e-museum.kz с разрешения музеев."],
    ["Құпиялылық", "Privacy", "Конфиденциальность"],
    ["Платформа жеке деректерді жинамайды. Таңдаулылар тек сіздің құрылғыңызда сақталады.", "The platform collects no personal data. Favorites are stored only on your device.", "Платформа не собирает личные данные. Избранное хранится только на вашем устройстве."],
    ["Даму жоспары", "Roadmap", "План развития"],
    ["Кезеңдер", "Stages", "Этапы"],
    ["Платформа бағыттар бойынша құрылған: жаңа бөлім қосу үшін тек деректер файлына жаңа бағыт пен нысандарды енгізу жеткілікті.",
      "The platform is organised by section: adding a new one only takes a new section and its objects in the data file.",
      "Платформа построена по направлениям: чтобы добавить раздел, достаточно внести новое направление и его объекты в файл данных."],
    ["Іске қосылды", "Live", "Запущено"],
    ["Жоспарда", "Planned", "В планах"]
  ];

  const IDX = { en: 1, ru: 2 };
  const norm = (s) => s.replace(/\s+/g, " ").trim();
  const DICT = { en: new Map(), ru: new Map() };
  ROWS.forEach((r) => { DICT.en.set(norm(r[0]), r[1]); DICT.ru.set(norm(r[0]), r[2]); });
  const word = (s, lang) => DICT[lang].get(s) || s;
  // Сан мен зат есім: plural(5, "en"|"ru", ["piece", "pieces"], ["произведение", "произведения", "произведений"])
  const plural = (n, lang, en, ru) => {
    n = Number(n);
    if (lang === "en") return `${n} ${n === 1 ? en[0] : en[1]}`;
    const a = n % 10, b = n % 100;
    return `${n} ${a === 1 && b !== 11 ? ru[0] : a >= 2 && a <= 4 && (b < 12 || b > 14) ? ru[1] : ru[2]}`;
  };
  const ART = [["artifact", "artifacts"], ["экспонат", "экспоната", "экспонатов"]];
  const PIECE = [["piece", "pieces"], ["произведение", "произведения", "произведений"]];
  const pl = (n, l, w) => plural(n, l, w[0], w[1]);

  // Сандары немесе атаулары бар мәтін: [үлгі, en, ru]. Функция болса, сәйкестіктің топтарын алады.
  const PATTERNS = [
    [/^(\d+) жәдігер$/, (m, n, l) => pl(n, l, ART)],
    [/^(\d+) шығарма$/, (m, n, l) => pl(n, l, PIECE)],
    [/^Тағы көрсету \((\d+) \/ (\d+)\)$/, "Show more ($1 / $2)", "Показать ещё ($1 / $2)"],
    [/^ЖИ киімді кигізуде… (\d+) с \(әдетте 2–3 минут\)$/, "The AI is dressing you… $1 s (usually 2–3 minutes)", "ИИ надевает одежду… $1 с (обычно 2–3 минуты)"],
    [/^Қазақстанның (\d+) мұражайында сақталған түпнұсқа жәдігерлер\.$/, "Original artifacts kept in $1 museums of Kazakhstan.", "Подлинные экспонаты из $1 музеев Казахстана."],
    [/^Барлық ұлттық киімдер: (\d+) жәдігер$/, (m, n, l) => `${l === "en" ? "All national clothing" : "Вся национальная одежда"}: ${pl(n, l, ART)}`],
    [/^Қазақстанның (\d+) мұражайында сақталған (\d+) ұлттық киім жәдігері: фотосы, сипаттамасы және деректері\.$/,
      "$2 national clothing artifacts from $1 museums of Kazakhstan, with photos, descriptions and data.",
      "$2 экспонатов национальной одежды из $1 музеев Казахстана: фото, описание и данные."],
    [/^(.+) туралы$/, "About the type: $1", "Об этом типе: $1"],
    [/^Барлық (.+) жәдігерлері: (\d+)$/, "All artifacts of this type: $2", "Все экспонаты этого типа: $2"],
    [/^Басқа (.+) жәдігерлері$/, "More artifacts of this type", "Другие экспонаты этого типа"],
    [/^(.+): басқа шығармалары$/, "$1: other works", "$1: другие произведения"],
    [/^Ән-күй · (.+)$/, (m, k, l) => `${word("Ән-күй", l)} · ${word(k, l)}`],
    [/^(Сырт киім|Негізгі киім|Бас киім|Аяқ киім|Белбеу) · (.+)$/, (m, c, t, l) => `${word(c, l)} · ${t}`],
    [/^(\d+)-фото$/, "Photo $1", "Фото $1"],
    [/^(.+): таңдаулыларға сақтау$/, "$1: save to favorites", "$1: добавить в избранное"],
    [/^(.+): таңдаулыларға сақталған$/, "$1: saved to favorites", "$1: в избранном"],
    [/^«(.+)» таңдаулыларға сақталды$/, "“$1” saved to favorites", "«$1» добавлено в избранное"],
    [/^«(.+)» таңдаулылардан алынды$/, "“$1” removed from favorites", "«$1» удалено из избранного"],
    [/^Тыңдау: (.+)$/, "Listen: $1", "Слушать: $1"],
    [/^(.+): аудио жазба әлі қосылмаған$/, "$1: no audio yet", "$1: аудио пока нет"],
    [/^Ұқсастығы (\d+) пайыз$/, "Similarity $1 percent", "Сходство $1 процентов"],
    [/^Дыбысының ұқсастығы: (\d+)%$/, (m, p, l) => `${word("Дыбысының ұқсастығы", l)}: ${p}%`],
    [/^(.+): (\d+) шығарма$/, (m, r, n, l) => `${word(r, l)}: ${pl(n, l, PIECE)}`],
    [/^(\d{4})–(\d{4}) жж\.$/, "$1–$2", "$1–$2 гг."],
    [/^(\d+) \/ (\d+) с$/, "$1 / $2 s", "$1 / $2 с"],
    [/^Аймақ көбіне автор бойынша анықталды(?: \((.+)\))?\. Карта:$/, (m, inner, l) => {
      const parts = (inner || "").split(", ").filter(Boolean).map((p) => p
        .replace(/^аймағы белгісіз: (\d+)$/, l === "en" ? "region unknown: $1" : "регион неизвестен: $1")
        .replace(/^жазылған жылы белгісіз: (\d+)$/, l === "en" ? "recording year unknown: $1" : "год записи неизвестен: $1"));
      const head = l === "en" ? "Regions are mostly inferred from the author" : "Регион определён в основном по автору";
      return `${head}${parts.length ? " (" + parts.join(", ") + ")" : ""}. ${l === "en" ? "Map:" : "Карта:"}`;
    }],
    [/^, ODbL\. Қазіргі облыстар \(Абай, Жетісу, Ұлытау облыстарымен\)\.$/,
      ", ODbL. Current regions (including Abai, Jetisu and Ulytau).",
      ", ODbL. Современные области (включая Абайскую, Жетысускую и Улытаускую)."]
  ];

  // Блок ішіндегі сөз тіркестері (мазмұнды аудармау үшін тек осы блоктарда)
  const FRAGMENTS = [
    [".track__meta, .photo-credit, .card__museum, .facts dd, .note", [
      [/орындаушы: /g, "performer: ", "исполнитель: "],
      [/Орындаған: /g, "Performed by: ", "Исполнитель: "],
      [/(\d{4}) ж\./g, "$1", "$1 г."],
      [/\b([IVX]+)\s*ғ\./g, "$1 c.", "$1 в."],
      [/([IVX]+) ғасыр/g, "$1 century", "$1 век"],
      [/, түгендеу № /g, ", inventory no. ", ", инв. № "],
      [/Фото мен сипаттама музейдің рұқсатымен пайдаланылды\./g, "Photo and description used with the museum's permission.", "Фото и описание использованы с разрешения музея."],
      [/(Батыс|Солтүстік|Орталық|Шығыс|Оңтүстік) Қазақстан/g, (m, l) => word(m, l)],
      [/Халық күйі/g, (m, l) => word(m, l)]
    ]]
  ];

  function translate(s, lang, el) {
    if (lang === "kk" || !/[Ѐ-ӿ]/.test(s)) return s;
    const lead = s.match(/^\s*/)[0], tail = s.match(/\s*$/)[0];
    const key = norm(s);
    if (!key) return s;
    const i = IDX[lang];
    let out = DICT[lang].get(key);
    if (out === undefined) {
      for (const p of PATTERNS) {
        const m = key.match(p[0]);
        if (!m) continue;
        out = typeof p[1] === "function" ? p[1](...m, lang) : key.replace(p[0], p[i]);
        break;
      }
    }
    if (out === undefined && el && el.closest) {
      for (const [sel, rules] of FRAGMENTS) {
        if (!el.closest(sel)) continue;
        let t = key;
        for (const r of rules) t = typeof r[1] === "function" ? t.replace(r[0], (m) => r[1](m, lang)) : t.replace(r[0], r[i]);
        if (t !== key) out = t;
      }
    }
    return out === undefined ? s : lead + out + tail;
  }

  let lang = "kk";
  try { lang = localStorage.getItem(KEY) || "kk"; } catch (e) {}
  if (!LANGS.some((l) => l.id === lang)) lang = "kk";

  // Түпнұсқа (қазақша) мәтін: тілді қайта ауыстырғанда содан аударылады
  const textOrig = new WeakMap();
  const attrOrig = new WeakMap();
  const ATTRS = ["placeholder", "aria-label", "title", "alt"];
  let busy = false;

  function applyText(node) {
    const cur = node.data;
    const rec = textOrig.get(node);
    const orig = rec && rec.out === cur ? rec.orig : cur;
    const parent = node.parentElement;
    if (!parent || /^(SCRIPT|STYLE|TEXTAREA)$/.test(parent.tagName) || parent.isContentEditable) return;
    // <option> мәні мәтінінен алынса, сүзгі бұзылмауы үшін түпнұсқасын value-ға жазу
    if (parent.tagName === "OPTION" && !parent.hasAttribute("value")) parent.setAttribute("value", orig);
    const out = translate(orig, lang, parent);
    if (out !== cur) node.data = out;
    textOrig.set(node, { orig, out });
  }

  function applyAttr(el, name) {
    const cur = el.getAttribute(name);
    if (cur === null) return;
    let recs = attrOrig.get(el);
    if (!recs) attrOrig.set(el, (recs = {}));
    const rec = recs[name];
    const orig = rec && rec.out === cur ? rec.orig : cur;
    const out = translate(orig, lang, el);
    if (out !== cur) el.setAttribute(name, out);
    recs[name] = { orig, out };
  }

  function walk(root) {
    if (root.nodeType === 3) { applyText(root); return; }
    if (root.nodeType !== 1) return;
    ATTRS.forEach((a) => root.hasAttribute(a) && applyAttr(root, a));
    root.querySelectorAll("[placeholder],[aria-label],[title],[alt]").forEach((el) => ATTRS.forEach((a) => el.hasAttribute(a) && applyAttr(el, a)));
    const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = tw.nextNode(); n; n = tw.nextNode()) applyText(n);
  }

  function run(fn) {
    if (busy) return;
    busy = true;
    try { fn(); } finally { busy = false; }
  }

  const mo = new MutationObserver((list) => run(() => {
    for (const m of list) {
      if (m.type === "childList") m.addedNodes.forEach(walk);
      else if (m.type === "characterData") applyText(m.target);
      else if (m.type === "attributes") applyAttr(m.target, m.attributeName);
    }
    mo.takeRecords(); // өзіміздің өзгерістерімізді қайта өңдемеу
  }));

  function setLang(next) {
    lang = next;
    try { localStorage.setItem(KEY, lang); } catch (e) {}
    document.documentElement.lang = (LANGS.find((l) => l.id === lang) || LANGS[1]).html;
    run(() => { walk(document.head.querySelector("title")); walk(document.body); mo.takeRecords(); });
    document.querySelectorAll("[data-lang]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.lang === lang)));
  }

  function mountSwitch() {
    const host = document.querySelector(".header-actions");
    if (!host || host.querySelector(".lang-switch")) return;
    const box = document.createElement("div");
    box.className = "lang-switch";
    box.setAttribute("role", "group");
    box.setAttribute("aria-label", "Тіл");
    box.innerHTML = LANGS.map((l) => `<button type="button" data-lang="${l.id}" lang="${l.html}" aria-pressed="${l.id === lang}">${l.label}</button>`).join("");
    host.prepend(box);
    box.addEventListener("click", (ev) => {
      const b = ev.target.closest("[data-lang]");
      if (b && b.dataset.lang !== lang) setLang(b.dataset.lang);
    });
  }

  function init() {
    mountSwitch();
    mo.observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
    setLang(lang);
  }

  // Скрипт body соңында қосылады: тақырып дайын, app.js бетті салғанда бақылаушы жұмыс істеп тұрады
  if (document.body) init();
  else document.addEventListener("DOMContentLoaded", init);

  window.MuraI18n = { get lang() { return lang; }, setLang, translate };
})();
