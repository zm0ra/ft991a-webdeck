import dashboardMessages from './dashboard-messages';
import memoryMessages from './memory-messages';

export const languages = [
  ['pl','🇵🇱','Polski'], ['en','🇬🇧','English'], ['de','🇩🇪','Deutsch'],
  ['fr','🇫🇷','Français'], ['es','🇪🇸','Español'], ['it','🇮🇹','Italiano'],
  ['pt','🇵🇹','Português'], ['nl','🇳🇱','Nederlands'], ['ru','🇷🇺','Русский'],
  ['zh','🇨🇳','中文'], ['ja','🇯🇵','日本語']
] as const;
export type Language = typeof languages[number][0];
export const language = $state<{code:Language}>({code:'pl'});
const storageKey = 'webdeck.language';

type Dictionary = Readonly<Record<string, string>>;
type LocaleMessages = { ui: Dictionary; catalog: Dictionary };
const emptyLocale: LocaleMessages = { ui: {}, catalog: {} };
const loaders: Record<Exclude<Language, 'pl'>, () => Promise<{ default: LocaleMessages }>> = {
  en: () => import('./locales/en.json'),
  de: () => import('./locales/de.json'),
  fr: () => import('./locales/fr.json'),
  es: () => import('./locales/es.json'),
  it: () => import('./locales/it.json'),
  pt: () => import('./locales/pt.json'),
  nl: () => import('./locales/nl.json'),
  ru: () => import('./locales/ru.json'),
  zh: () => import('./locales/zh.json'),
  ja: () => import('./locales/ja.json')
};
let activeLocale = $state.raw<LocaleMessages>(emptyLocale);
let selection = 0;

export async function setLanguage(code: Language): Promise<boolean | null> {
  const request = ++selection;
  if (code === language.code) return true;
  let next: LocaleMessages;
  try {
    next = code === 'pl' ? emptyLocale : (await loaders[code]()).default;
  } catch {
    return request === selection ? false : null;
  }
  if (request !== selection) return null;

  activeLocale = next;
  language.code = code;
  document.documentElement.lang = code;
  document.dispatchEvent(new Event('webdeck-languagechange'));
  try { localStorage.setItem(storageKey, code); } catch { /* Session-only choice. */ }
  return true;
}

export function restoreLanguage() {
  try {
    const saved = localStorage.getItem(storageKey);
    const match = languages.find(([code]) => code === saved);
    if (match) void setLanguage(match[0]);
  } catch { /* Polish is the default. */ }
}

const messages: Record<string, string[]> = {};
function row(source:string, translations:string) {
  messages[source] = [source, ...translations.split('|')];
}
row('Język','Language|Sprache|Langue|Idioma|Lingua|Idioma|Taal|Язык|语言|言語');
row('Ustawienia','Settings|Einstellungen|Réglages|Ajustes|Impostazioni|Definições|Instellingen|Настройки|设置|設定');
row('Dziennik QSO','QSO log|QSO-Logbuch|Journal QSO|Libro de guardia|Registro QSO|Diário QSO|QSO-logboek|Журнал QSO|通联日志|交信ログ');
row('Pamięci','Memories|Speicher|Mémoires|Memorias|Memorie|Memórias|Geheugens|Каналы памяти|存储信道|メモリー');
row('Pomoc','Help|Hilfe|Aide|Ayuda|Aiuto|Ajuda|Help|Справка|帮助|ヘルプ');
row('Widoki','Views|Ansichten|Vues|Vistas|Viste|Vistas|Weergaven|Экраны|视图|画面');
row('Obsługa radia','Radio operation|Funkbetrieb|Commande radio|Control de radio|Comandi radio|Controlo do rádio|Radiobediening|Управление радио|电台操作|無線機操作');
row('Pulpit','Dashboard|Bedienpult|Tableau de bord|Panel principal|Pannello principale|Painel principal|Dashboard|Панель управления|控制面板|ダッシュボード');
row('Cyfrowe','Digital modes|Digitalbetriebsarten|Modes numériques|Modos digitales|Modi digitali|Modos digitais|Digitale modi|Цифровые режимы|数字模式|デジタルモード');
row('Telegrafia CW','CW telegraphy|CW-Telegrafie|Télégraphie CW|Telegrafía CW|Telegrafia CW|Telegrafia CW|CW-telegrafie|Телеграф CW|CW 电报|CW 電信');
row('Konfiguracja radia','Radio settings|Funkeinstellungen|Réglages radio|Ajustes de radio|Impostazioni radio|Definições do rádio|Radio-instellingen|Настройки радио|电台设置|無線機設定');
row('Atlas radia','Radio atlas|Geräteatlas|Atlas radio|Atlas de la radio|Atlante radio|Atlas do rádio|Radioatlas|Атлас радио|电台图解|無線機ガイド');
row('Stan i połączenie','Status and connection|Status und Verbindung|État et connexion|Estado y conexión|Stato e connessione|Estado e ligação|Status en verbinding|Состояние и подключение|状态与连接|状態と接続');
row('System','System|System|Système|Sistema|Sistema|Sistema|Systeem|Система|系统|システム');
row('Lokalny','Local|Ortszeit|Locale|Local|Locale|Local|Lokaal|Местное|本地|現地');
row('Zamknij','Close|Schließen|Fermer|Cerrar|Chiudi|Fechar|Sluiten|Закрыть|关闭|閉じる');
row('Brak połączenia','Disconnected|Nicht verbunden|Déconnecté|Desconectado|Disconnesso|Desligado|Niet verbonden|Нет соединения|未连接|未接続');
row('Łączenie…','Connecting…|Verbinden…|Connexion…|Conectando…|Connessione…|A ligar…|Verbinden…|Подключение…|正在连接…|接続中…');
row('Połącz radio','Connect radio|Funkgerät verbinden|Connecter la radio|Conectar radio|Collega radio|Ligar rádio|Radio verbinden|Подключить радио|连接电台|無線機に接続');
row('Rozłącz','Disconnect|Trennen|Déconnecter|Desconectar|Disconnetti|Desligar|Verbinding verbreken|Отключить|断开连接|切断');
row('Połączenie','Connection|Verbindung|Connexion|Conexión|Connessione|Ligação|Verbinding|Подключение|连接|接続');
row('Menu radia','Radio menu|Funkmenü|Menu radio|Menú de radio|Menu radio|Menu do rádio|Radiomenu|Меню радио|电台菜单|無線機メニュー');
row('Stanowisko i czas','Station and time|Station und Zeit|Station et heure|Estación y hora|Stazione e ora|Estação e hora|Station en tijd|Станция и время|电台与时间|局情報と時刻');
row('Korektor TX','TX equalizer|TX-Equalizer|Égaliseur TX|Ecualizador TX|Equalizzatore TX|Equalizador TX|TX-equalizer|Эквалайзер TX|发射均衡器|送信イコライザー');
row('Koder tonów','Tone encoder|Tongeber|Codeur de tonalité|Codificador de tonos|Codificatore di toni|Codificador de tons|Toonencoder|Кодер тонов|音调编码器|トーンエンコーダー');
row('Odbiór bezpośredni (Semi-REV)','Direct receive (Semi-REV)|Direktempfang (Semi-REV)|Réception directe (Semi-REV)|Recepción directa (Semi-REV)|Ricezione diretta (Semi-REV)|Receção direta (Semi-REV)|Directe ontvangst (Semi-REV)|Прямой приём (Semi-REV)|直接接收 (Semi-REV)|直接受信 (Semi-REV)');
row('Kopia zapasowa','Backup|Sicherung|Sauvegarde|Copia de seguridad|Backup|Cópia de segurança|Back-up|Резервная копия|备份|バックアップ');
row('Motyw','Theme|Design|Thème|Tema|Tema|Tema|Thema|Тема|主题|テーマ');
row('Wygląd konsoli','Console appearance|Konsolendesign|Apparence de la console|Aspecto de la consola|Aspetto della console|Aspeto da consola|Consoleweergave|Оформление консоли|控制台外观|コンソールの外観');
row('Własny','Custom|Benutzerdefiniert|Personnalisé|Personalizado|Personalizzato|Personalizado|Aangepast|Свой|自定义|カスタム');
row('Zielony','Green|Grün|Vert|Verde|Verde|Verde|Groen|Зелёный|绿色|緑');
row('Błękitny','Blue|Blau|Bleu|Azul|Blu|Azul|Blauw|Голубой|蓝色|青');
row('Zielony luminofor','Green phosphor|Grüner Phosphor|Phosphore vert|Fósforo verde|Fosforo verde|Fósforo verde|Groene fosfor|Зелёный люминофор|绿色荧光|緑色蛍光体');
row('Miedź i bursztyn','Copper and amber|Kupfer und Bernstein|Cuivre et ambre|Cobre y ámbar|Rame e ambra|Cobre e âmbar|Koper en amber|Медь и янтарь|铜与琥珀|銅と琥珀');
row('Morski','Sea green|Meeresgrün|Vert marin|Verde mar|Verde mare|Verde-mar|Zeegroen|Морская зелень|海绿色|海緑色');
row('Granat i złoto','Navy and gold|Marineblau und Gold|Bleu marine et or|Azul marino y oro|Blu marino e oro|Azul-marinho e ouro|Marineblauw en goud|Тёмно-синий и золото|藏蓝与金色|紺と金');
row('Wrzos i lód','Heather and ice|Heide und Eis|Bruyère et glace|Brezo y hielo|Erica e ghiaccio|Urze e gelo|Heide en ijs|Вереск и лёд|石南紫与冰蓝|ヘザーと氷');
row('Oliwka i piasek','Olive and sand|Oliv und Sand|Olive et sable|Oliva y arena|Oliva e sabbia|Oliva e areia|Olijf en zand|Олива и песок|橄榄绿与沙色|オリーブと砂');
row('Lodowiec','Glacier|Gletscher|Glacier|Glaciar|Ghiacciaio|Glaciar|Gletsjer|Ледник|冰川|氷河');
row('Bursztynowy','Amber|Bernstein|Ambre|Ámbar|Ambra|Âmbar|Amber|Янтарный|琥珀色|琥珀色');
row('Fioletowy','Violet|Violett|Violet|Violeta|Viola|Violeta|Paars|Фиолетовый|紫色|紫');
row('Kolor paneli i kontrolek','Panel and control color|Farbe der Bedienfelder|Couleur des panneaux et commandes|Color de paneles y controles|Colore di pannelli e comandi|Cor dos painéis e controlos|Kleur van panelen en bediening|Цвет панелей и элементов управления|面板与控件颜色|パネルと操作部の色');
row('Kolor odczytów i wykresów','Reading and chart color|Farbe der Anzeigen und Diagramme|Couleur des valeurs et graphiques|Color de lecturas y gráficos|Colore di letture e grafici|Cor das leituras e gráficos|Kleur van waarden en grafieken|Цвет показаний и графиков|读数与图表颜色|数値とグラフの色');
row("NADAWANIE","Transmit|Senden|Émission|Transmisión|Trasmissione|Transmissão|Zenden|Передача|发射|送信");
row("RĘCZNE PTT","Manual PTT|Manuelles PTT|PTT manuel|PTT manual|PTT manuale|PTT manual|Handmatige PTT|Ручной PTT|手动 PTT|手動 PTT");
row("OSCYLOSKOP","Oscilloscope|Oszilloskop|Oscilloscope|Osciloscopio|Oscilloscopio|Osciloscópio|Oscilloscoop|Осциллограф|示波器|オシロスコープ");
row("WODOSPAD AUDIO","Audio waterfall|Audio-Wasserfall|Cascade audio|Cascada de audio|Cascata audio|Cascata de áudio|Audiowaterval|Водопад аудио|音频瀑布图|音声ウォーターフォール");
row("RX DSP / FILTR","RX DSP / Filter|RX DSP / Filter|DSP RX / Filtre|DSP RX / Filtro|DSP RX / Filtro|DSP RX / Filtro|RX DSP / Filter|DSP RX / Фильтр|接收 DSP / 滤波器|受信 DSP / フィルター");
row("FM / PRZEMIENNIK","FM / Repeater|FM / Relais|FM / Relais|FM / Repetidor|FM / Ripetitore|FM / Repetidor|FM / Repeater|FM / Репитер|FM / 中继|FM / レピーター");
row("PAMIĘĆ","Memory|Speicher|Mémoire|Memoria|Memoria|Memória|Geheugen|Память|存储|メモリー");
row("QSO / NAGRANIA","QSO / Recordings|QSO / Aufnahmen|QSO / Enregistrements|QSO / Grabaciones|QSO / Registrazioni|QSO / Gravações|QSO / Opnamen|QSO / Записи|通联 / 录音|交信 / 録音");
row("Edytuj","Edit|Bearbeiten|Modifier|Editar|Modifica|Editar|Bewerken|Изменить|编辑|編集");
row("Loguj QSO","Log QSO|QSO eintragen|Consigner un QSO|Registrar QSO|Registra QSO|Registar QSO|QSO loggen|Записать QSO|记录通联|交信を記録");
row("Lista kanałów","Channel list|Kanalliste|Liste des canaux|Lista de canales|Elenco canali|Lista de canais|Kanalenlijst|Список каналов|信道列表|チャンネル一覧");
row("Filtry radia","Radio filters|Funkfilter|Filtres radio|Filtros de radio|Filtri radio|Filtros do rádio|Radiofilters|Фильтры радио|电台滤波器|無線機フィルター");
row("Funkcje CW","CW functions|CW-Funktionen|Fonctions CW|Funciones CW|Funzioni CW|Funções CW|CW-functies|Функции CW|CW 功能|CW 機能");
row("Tryb tonu","Tone mode|Tonmodus|Mode tonalité|Modo de tono|Modo tono|Modo de tom|Toonmodus|Режим тона|音调模式|トーンモード");
row("Próg VSQL","VSQL threshold|VSQL-Schwelle|Seuil VSQL|Umbral VSQL|Soglia VSQL|Limiar VSQL|VSQL-drempel|Порог VSQL|VSQL 阈值|VSQL しきい値");
row("Linia","Line|Linie|Ligne|Línea|Linea|Linha|Lijn|Линия|曲线|折れ線");
row("Słupki","Bars|Balken|Barres|Barras|Barre|Barras|Balken|Столбцы|柱状|棒グラフ");
row("Tory audio","Audio paths|Audiowege|Circuits audio|Rutas de audio|Percorsi audio|Percursos de áudio|Audiopaden|Аудиотракты|音频通路|音声経路");
row("Pasmo RX","RX band|RX-Band|Bande RX|Banda RX|Banda RX|Banda RX|RX-band|Диапазон RX|接收频段|受信帯域");
row("Anuluj","Cancel|Abbrechen|Annuler|Cancelar|Annulla|Cancelar|Annuleren|Отмена|取消|キャンセル");
row("Ustaw Hz","Set Hz|Hz setzen|Régler en Hz|Fijar Hz|Imposta Hz|Definir Hz|Hz instellen|Задать Гц|设置 Hz|Hz を設定");
row("Historia","History|Verlauf|Historique|Historial|Cronologia|Histórico|Geschiedenis|История|历史|履歴");
row("PROPAGACJA","Propagation|Ausbreitung|Propagation|Propagación|Propagazione|Propagação|Propagatie|Прохождение|电波传播|電波伝搬");
row("Odśwież","Refresh|Aktualisieren|Actualiser|Actualizar|Aggiorna|Atualizar|Vernieuwen|Обновить|刷新|更新");
row("Klaster DX","DX cluster|DX-Cluster|Cluster DX|Clúster DX|Cluster DX|Cluster DX|DX-cluster|DX-кластер|DX 集群|DX クラスター");
row("Otwórz dziennik","Open log|Logbuch öffnen|Ouvrir le journal|Abrir registro|Apri registro|Abrir diário|Logboek openen|Открыть журнал|打开日志|ログを開く");
row("Nowe QSO","New QSO|Neues QSO|Nouveau QSO|Nuevo QSO|Nuovo QSO|Novo QSO|Nieuw QSO|Новое QSO|新通联|新規交信");
row("WŁ.","On|Ein|Marche|Activar|On|Ligar|Aan|Вкл.|开|オン");
row("WYŁ.","Off|Aus|Arrêt|Desactivar|Off|Desligar|Uit|Выкл.|关|オフ");
row("Redukcja zakłóceń","Noise reduction|Störunterdrückung|Réduction du bruit|Reducción de ruido|Riduzione del rumore|Redução de ruído|Ruisonderdrukking|Шумоподавление|降噪|ノイズ低減");
row("Zapisz","Save|Speichern|Enregistrer|Guardar|Salva|Guardar|Opslaan|Сохранить|保存|保存");
row("Usuń","Delete|Löschen|Supprimer|Eliminar|Elimina|Eliminar|Verwijderen|Удалить|删除|削除");
row("Odczytaj z radia","Read from radio|Vom Funkgerät lesen|Lire depuis la radio|Leer de la radio|Leggi dalla radio|Ler do rádio|Radio uitlezen|Считать из радио|从电台读取|無線機から読み込む");
row("Zmień motyw","Change theme|Design wechseln|Changer de thème|Cambiar tema|Cambia tema|Alterar tema|Thema wijzigen|Сменить тему|切换主题|テーマを変更");
row("Tryb jasny","Light mode|Heller Modus|Mode clair|Modo claro|Modalità chiara|Modo claro|Lichte modus|Светлый режим|浅色模式|ライトモード");
row("Brak odczytu","No reading|Kein Messwert|Aucune lecture|Sin lectura|Nessuna lettura|Sem leitura|Geen uitlezing|Нет показаний|暂无读数|読み取り値なし");
row("nieustalony","unknown|unbekannt|inconnu|desconocido|sconosciuto|desconhecido|onbekend|неизвестно|未知|不明");
row("Sugerowany tryb","Suggested mode|Empfohlene Betriebsart|Mode conseillé|Modo sugerido|Modo consigliato|Modo sugerido|Aanbevolen modus|Рекомендуемый режим|建议模式|推奨モード");
row("Tryb nieustalony","Unknown mode|Modus unbekannt|Mode inconnu|Modo desconocido|Modo sconosciuto|Modo desconhecido|Onbekende modus|Режим неизвестен|模式未知|モード不明");
row("Edytujesz","Editing|In Bearbeitung|En modification|En edición|In modifica|Em edição|In bewerking|Редактирование|编辑中|編集中");
row("Brak bieżącego odczytu","No current reading|Kein aktueller Messwert|Aucune lecture actuelle|Sin lectura actual|Nessuna lettura attuale|Sem leitura atual|Geen actuele uitlezing|Нет текущих показаний|暂无当前读数|現在の値なし");
row("Poza zakresem skali pasm","Outside band scale|Außerhalb der Bandskala|Hors échelle de bande|Fuera de la escala de banda|Fuori scala di banda|Fora da escala de banda|Buiten de bandschaal|Вне шкалы диапазона|超出频段刻度范围|バンド表示範囲外");
row("Kliknij częstotliwość, aby ją wpisać","Click the frequency to enter a value|Frequenz zum Eingeben anklicken|Cliquez sur la fréquence pour la saisir|Pulse la frecuencia para introducirla|Fai clic sulla frequenza per inserirla|Clique na frequência para a introduzir|Klik op de frequentie om deze in te voeren|Нажмите на частоту для ввода|点击频率以输入数值|周波数をクリックして入力");
row("Enter zatwierdza, Esc anuluje","Enter confirms, Esc cancels|Enter bestätigt, Esc bricht ab|Entrée valide, Échap annule|Intro confirma, Esc cancela|Invio conferma, Esc annulla|Enter confirma, Esc cancela|Enter bevestigt, Esc annuleert|Enter подтверждает, Esc отменяет|Enter 确认，Esc 取消|Enter で確定、Esc で取消");
row("RX audio wyłączone","RX audio off|RX-Audio aus|Audio RX désactivé|Audio RX desactivado|Audio RX disattivato|Áudio RX desligado|RX-audio uit|Приём звука выключен|接收音频已关闭|受信音声オフ");
row("Brak próbek audio RX","No RX audio samples|Keine RX-Audiodaten|Aucun échantillon audio RX|Sin muestras de audio RX|Nessun campione audio RX|Sem amostras de áudio RX|Geen RX-audiomonsters|Нет аудиоданных RX|暂无接收音频采样|受信音声サンプルなし");
row("Moc TX (W)","TX power (W)|Sendeleistung (W)|Puissance TX (W)|Potencia TX (W)|Potenza TX (W)|Potência TX (W)|Zendvermogen (W)|Мощность TX (Вт)|发射功率 (W)|送信出力 (W)");
row("Tempo CW","CW speed|CW-Tempo|Vitesse CW|Velocidad CW|Velocità CW|Velocidade CW|CW-snelheid|Скорость CW|CW 速度|CW 速度");
row("Mikrofon","Microphone|Mikrofon|Microphone|Micrófono|Microfono|Microfone|Microfoon|Микрофон|麦克风|マイク");
row("przeglądarka przez USB","browser via USB|Browser über USB|navigateur via USB|navegador por USB|browser via USB|navegador por USB|browser via USB|браузер через USB|浏览器通过 USB|ブラウザー経由の USB");
row("PTT najpierw sprawdzi i przygotuje tor USB","PTT first checks and prepares USB audio|PTT prüft und aktiviert zuerst USB-Audio|Le PTT vérifie et prépare d’abord l’audio USB|PTT primero comprueba y prepara el audio USB|Il PTT verifica e prepara prima l’audio USB|O PTT verifica e prepara primeiro o áudio USB|PTT controleert eerst het USB-audiopad|PTT сначала проверит и подготовит аудиотракт USB|PTT 将先检查并准备 USB 音频通路|PTT は先に USB 音声経路を確認して準備します");
row("Tor USB przygotowany","USB audio ready|USB-Audio bereit|Audio USB prêt|Audio USB listo|Audio USB pronto|Áudio USB pronto|USB-audio gereed|Аудиотракт USB готов|USB 音频已就绪|USB 音声準備完了");
row("Przytrzymaj: nadawaj · kliknij: zatrzaśnij TX","Hold to transmit · click to latch TX|Zum Senden halten · zum Einrasten klicken|Maintenir pour émettre · cliquer pour verrouiller TX|Mantenga para transmitir · pulse para enclavar TX|Tieni premuto per trasmettere · clic per bloccare TX|Mantenha para transmitir · clique para fixar TX|Vasthouden om te zenden · klikken om TX vast te zetten|Удерживайте для передачи · нажмите для фиксации TX|按住发射 · 单击锁定发射|長押しで送信 · クリックで送信を保持");
row("Brak połączenia CAT z radiem.","No CAT connection to the radio.|Keine CAT-Verbindung zum Funkgerät.|Aucune connexion CAT à la radio.|Sin conexión CAT con la radio.|Nessuna connessione CAT alla radio.|Sem ligação CAT ao rádio.|Geen CAT-verbinding met de radio.|Нет CAT-соединения с радио.|未通过 CAT 连接电台。|無線機との CAT 接続なし。");
row("Nadawanie pliku audio","Transmit audio file|Audiodatei senden|Émettre un fichier audio|Transmitir archivo de audio|Trasmetti file audio|Transmitir ficheiro de áudio|Audiobestand uitzenden|Передача аудиофайла|发射音频文件|音声ファイル送信");
row("bieżący odczyt","current reading|aktueller Messwert|lecture actuelle|lectura actual|lettura attuale|leitura atual|actuele uitlezing|текущие показания|当前读数|現在の値");
row("Pole spokojne","Quiet field|Ruhiges Feld|Champ calme|Campo tranquilo|Campo quieto|Campo calmo|Rustig veld|Спокойное поле|地磁平静|地磁気静穏");
row("Pole aktywne","Active field|Aktives Feld|Champ actif|Campo activo|Campo attivo|Campo ativo|Actief veld|Активное поле|地磁活跃|地磁気活動中");
row("Burza geomagnetyczna","Geomagnetic storm|Geomagnetischer Sturm|Tempête géomagnétique|Tormenta geomagnética|Tempesta geomagnetica|Tempestade geomagnética|Geomagnetische storm|Геомагнитная буря|地磁暴|磁気嵐");
row("Ostatnie pomiary Kp, godziny UTC","Latest Kp readings, UTC|Letzte Kp-Werte, UTC|Dernières mesures Kp, UTC|Últimas mediciones Kp, UTC|Ultime misure Kp, UTC|Últimas medições Kp, UTC|Laatste Kp-metingen, UTC|Последние измерения Kp, UTC|最近的 Kp 测量值，UTC|直近の Kp 測定値、UTC");
row("Źródło","Source|Quelle|Source|Fuente|Fonte|Fonte|Bron|Источник|来源|出典");
row("Standard","Standard|Standard|Standard|Estándar|Standard|Padrão|Standaard|Стандарт|标准|標準");
row("Przejdź do zawartości","Skip to content|Zum Inhalt|Aller au contenu|Saltar al contenido|Vai al contenuto|Ir para o conteúdo|Naar inhoud|Перейти к содержимому|跳至内容|本文へ移動");
row("Praca z radiem","Radio operation|Funkbetrieb|Commande radio|Control de radio|Comandi radio|Operação do rádio|Radiobediening|Управление радио|电台操作|無線機操作");
row("DSP audio RX","RX audio DSP|RX-Audio-DSP|DSP audio RX|DSP de audio RX|DSP audio RX|DSP de áudio RX|RX-audio-DSP|DSP звука RX|接收音频 DSP|受信音声 DSP");
row("Pobieranie…","Loading…|Wird geladen…|Chargement…|Cargando…|Caricamento…|A carregar…|Laden…|Загрузка…|加载中…|読み込み中…");
row("Ostatni znany stan","Last known state|Letzter bekannter Zustand|Dernier état connu|Último estado conocido|Ultimo stato noto|Último estado conhecido|Laatst bekende toestand|Последнее известное состояние|上次已知状态|最後に確認した状態");
row("Ciągłe odszumianie","Continuous noise reduction|Ständige Rauschunterdrückung|Réduction continue du bruit|Reducción continua de ruido|Riduzione continua del rumore|Redução contínua de ruído|Continue ruisonderdrukking|Постоянное шумоподавление|持续降噪|連続ノイズ低減");
row("Słabe sygnały","Weak signals|Schwache Signale|Signaux faibles|Señales débiles|Segnali deboli|Sinais fracos|Zwakke signalen|Слабые сигналы|弱信号|弱い信号");
row("Czuły","Sensitive|Empfindlich|Sensible|Sensible|Sensibile|Sensível|Gevoelig|Чувствительный|灵敏|高感度");
row("Selektywny","Selective|Selektiv|Sélectif|Selectivo|Selettivo|Seletivo|Selectief|Избирательный|选择性|選択的");
row("Silne sygnały","Strong signals|Starke Signale|Signaux forts|Señales fuertes|Segnali forti|Sinais fortes|Sterke signalen|Сильные сигналы|强信号|強い信号");
// Settings, memory editor and contextual help labels.
row('Sekcje ustawień','Settings sections|Einstellungsbereiche|Sections des réglages|Secciones de ajustes|Sezioni delle impostazioni|Secções de definições|Instellingensecties|Разделы настроек|设置部分|設定セクション');
row('Sekcja ustawień','Settings section|Einstellungsbereich|Section des réglages|Sección de ajustes|Sezione impostazioni|Secção de definições|Instellingensectie|Раздел настроек|设置部分|設定セクション');
row('Stan CAT','CAT status|CAT-Status|État CAT|Estado CAT|Stato CAT|Estado CAT|CAT-status|Состояние CAT|CAT 状态|CAT 状態');
row('Połączono','Connected|Verbunden|Connecté|Conectado|Connesso|Ligado|Verbonden|Подключено|已连接|接続済み');
row('Ustaw połączenie CAT','Configure CAT connection|CAT-Verbindung einrichten|Configurer la connexion CAT|Configurar conexión CAT|Configura connessione CAT|Configurar ligação CAT|CAT-verbinding instellen|Настроить CAT-соединение|设置 CAT 连接|CAT 接続を設定');
row('Tory audio','Audio paths|Audiopfade|Parcours audio|Rutas de audio|Percorsi audio|Percursos de áudio|Audiopaden|Аудиотракты|音频通路|音声経路');
row('Odsłuch RX i mikrofon TX','RX monitoring and TX microphone|RX-Mithören und TX-Mikrofon|Écoute RX et micro TX|Monitorización RX y micrófono TX|Ascolto RX e microfono TX|Monitorização RX e microfone TX|RX-monitoring en TX-microfoon|Прослушивание RX и микрофон TX|接收监听与发射麦克风|受信モニターと送信マイク');
row('Źródło mikrofonu PTT','PTT microphone source|PTT-Mikrofonquelle|Source du micro PTT|Fuente del micrófono PTT|Sorgente microfono PTT|Fonte do microfone PTT|PTT-microfoonbron|Источник микрофона PTT|PTT 麦克风来源|PTT マイク入力');
row('Mikrofon przeglądarki przez USB','Browser microphone over USB|Browsermikrofon über USB|Micro du navigateur via USB|Micrófono del navegador por USB|Microfono del browser via USB|Microfone do navegador por USB|Browsermicrofoon via USB|Микрофон браузера через USB|通过 USB 使用浏览器麦克风|ブラウザーのマイクを USB 経由で使用');
row('Mikrofon radia','Radio microphone|Funkgerätemikrofon|Micro de la radio|Micrófono de la radio|Microfono della radio|Microfone do rádio|Radiomicrofoon|Микрофон радио|电台麦克风|無線機のマイク');
row('Zachowaj szkic','Keep draft|Entwurf behalten|Conserver le brouillon|Conservar borrador|Mantieni bozza|Manter rascunho|Concept bewaren|Сохранить черновик|保留草稿|下書きを保持');
row('Porzuć szkic','Discard draft|Entwurf verwerfen|Abandonner le brouillon|Descartar borrador|Scarta bozza|Descartar rascunho|Concept verwerpen|Отменить черновик|放弃草稿|下書きを破棄');
row('Odczytaj kanały','Read channels|Kanäle auslesen|Lire les canaux|Leer canales|Leggi canali|Ler canais|Kanalen uitlezen|Считать каналы|读取频道|チャンネルを読み込む');
row('Start skanu','Start scan|Scan starten|Démarrer le balayage|Iniciar búsqueda|Avvia scansione|Iniciar varrimento|Scan starten|Начать сканирование|开始扫描|スキャン開始');
row('STOP skan','Stop scan|Scan stoppen|Arrêter le balayage|Detener búsqueda|Ferma scansione|Parar varrimento|Scan stoppen|Остановить сканирование|停止扫描|スキャン停止');
row('Nazwa kanału','Channel name|Kanalname|Nom du canal|Nombre del canal|Nome canale|Nome do canal|Kanaalnaam|Название канала|频道名称|チャンネル名');
row('Częstotliwość','Frequency|Frequenz|Fréquence|Frecuencia|Frequenza|Frequência|Frequentie|Частота|频率|周波数');
row('Tryb','Mode|Betriebsart|Mode|Modo|Modo|Modo|Modus|Режим|模式|モード');
row('Filtr','Filter|Filter|Filtre|Filtro|Filtro|Filtro|Filter|Фильтр|滤波器|フィルター');
row('Ton','Tone|Ton|Tonalité|Tono|Tono|Tom|Toon|Тон|音调|トーン');
row('Zapisz szkic','Save draft|Entwurf speichern|Enregistrer le brouillon|Guardar borrador|Salva bozza|Guardar rascunho|Concept opslaan|Сохранить черновик|保存草稿|下書きを保存');
row('Edytuj kanał','Edit channel|Kanal bearbeiten|Modifier le canal|Editar canal|Modifica canale|Editar canal|Kanaal bewerken|Изменить канал|编辑频道|チャンネルを編集');
row('Wszystkie kanały','All channels|Alle Kanäle|Tous les canaux|Todos los canales|Tutti i canali|Todos os canais|Alle kanalen|Все каналы|所有频道|全チャンネル');
row('Kanały odczytane','Read channels|Ausgelesene Kanäle|Canaux lus|Canales leídos|Canali letti|Canais lidos|Uitgelezen kanalen|Считанные каналы|已读取频道|読み込み済みチャンネル');
row('Nieustalona','Unknown|Unbekannt|Inconnue|Desconocida|Sconosciuta|Desconhecida|Onbekend|Неизвестно|未知|不明');
row('Aktualna wartość radia','Current radio value|Aktueller Funkgerätewert|Valeur actuelle de la radio|Valor actual de la radio|Valore attuale della radio|Valor atual do rádio|Huidige radiowaarde|Текущее значение радио|电台当前值|無線機の現在値');
row('Fabryczna wartość według dokumentacji','Factory value in the manual|Werkseinstellung laut Handbuch|Valeur usine indiquée dans le manuel|Valor de fábrica según el manual|Valore predefinito da manuale|Valor de fábrica segundo o manual|Fabriekswaarde volgens de handleiding|Заводское значение по руководству|手册中的出厂值|取扱説明書に記載された初期値');
row('Wartość fabryczna z instrukcji nie jest odczytem Twojego radia.','The factory value in the manual is not a reading from your radio.|Der Werkswert im Handbuch ist kein Messwert deines Funkgeräts.|La valeur usine du manuel ne correspond pas à une lecture de votre radio.|El valor de fábrica del manual no es una lectura de tu radio.|Il valore di fabbrica nel manuale non è una lettura della radio.|O valor de fábrica do manual não é uma leitura do seu rádio.|De fabriekswaarde in de handleiding is geen meting van je radio.|Заводское значение из руководства не является показанием вашего радио.|手册中的出厂值不是电台的实测值。|取扱説明書の初期値は、無線機から読み取った値ではありません。');
row('Odczyt i zapis wykonasz w Menu radia.','Read and write settings in the Radio menu.|Werte liest und schreibst du im Funkmenü.|La lecture et l’écriture se font dans le menu radio.|Lee y guarda los valores en el menú de radio.|Leggi e scrivi i valori nel menu radio.|Lê e grava os valores no menu do rádio.|Waarden lezen en schrijven doe je in het radiomenu.|Чтение и запись доступны в меню радио.|请在电台菜单中读取和写入。|読み取りと書き込みは無線機メニューで行います。');
row('Gdzie znaleźć','Where to find it|Fundstelle|Où le trouver|Dónde encontrarlo|Dove trovarlo|Onde encontrar|Waar te vinden|Где найти|查找位置|場所');
row('Zakres i opcje','Range and options|Bereich und Optionen|Plage et options|Rango y opciones|Intervallo e opzioni|Intervalo e opções|Bereik en opties|Диапазон и параметры|范围与选项|範囲と選択肢');
row('Kiedy używać','When to use|Wann verwenden|Quand l’utiliser|Cuándo usarlo|Quando usarlo|Quando usar|Wanneer gebruiken|Когда использовать|适用场景|使用する場面');
row('Zależności i źródła','Dependencies and sources|Abhängigkeiten und Quellen|Dépendances et sources|Dependencias y fuentes|Dipendenze e fonti|Dependências e fontes|Afhankelijkheden en bronnen|Зависимости и источники|依赖项与来源|依存関係と出典');
row('Wszystkie funkcje','All functions|Alle Funktionen|Toutes les fonctions|Todas las funciones|Tutte le funzioni|Todas as funções|Alle functies|Все функции|所有功能|すべての機能');
row('Wyszukaj','Search|Suchen|Rechercher|Buscar|Cerca|Pesquisar|Zoeken|Поиск|搜索|検索');
row('Nazwa, zastosowanie, EX lub przycisk','Name, use, EX or control|Name, Verwendung, EX oder Bedienelement|Nom, usage, EX ou commande|Nombre, uso, EX o control|Nome, uso, EX o comando|Nome, utilização, EX ou controlo|Naam, gebruik, EX of bediening|Название, назначение, EX или элемент управления|名称、用途、EX 或控件|名前、用途、EX または操作部');
row('Brak pasujących funkcji. Zmień nazwę lub numer.','No matching functions. Try another name or number.|Keine passenden Funktionen. Ändere Name oder Nummer.|Aucune fonction correspondante. Essayez un autre nom ou numéro.|No hay funciones coincidentes. Prueba otro nombre o número.|Nessuna funzione corrispondente. Prova un altro nome o numero.|Nenhuma função correspondente. Tenta outro nome ou número.|Geen overeenkomende functies. Probeer een andere naam of nummer.|Подходящие функции не найдены. Измените название или номер.|没有匹配的功能。请更换名称或编号。|該当する機能がありません。別の名前か番号を試してください。');
row('Nie wysyła poleceń do radia.','It does not send commands to the radio.|Es sendet keine Befehle an das Funkgerät.|Aucune commande n’est envoyée à la radio.|No envía comandos a la radio.|Non invia comandi alla radio.|Não envia comandos para o rádio.|Er worden geen opdrachten naar de radio gestuurd.|Команды на радио не отправляются.|不会向电台发送指令。|無線機にコマンドは送信されません。');
row('Poznaj FT-991A','Explore the FT-991A|Den FT-991A kennenlernen|Découvrir le FT-991A|Conoce el FT-991A|Scopri FT-991A|Conheça o FT-991A|Ontdek de FT-991A|Знакомство с FT-991A|了解 FT-991A|FT-991A を知る');
row('Wybierz element na panelu lub wyszukaj funkcję. Atlas jest pomocą tylko do odczytu. Nie wysyła poleceń do radia.','Select a control on the panel or search for a function. The atlas is read-only and does not send commands to the radio.|Wähle ein Bedienelement oder suche nach einer Funktion. Der Atlas ist schreibgeschützt und sendet keine Befehle an das Funkgerät.|Sélectionnez une commande ou recherchez une fonction. L’atlas est en lecture seule et n’envoie aucune commande à la radio.|Selecciona un control o busca una función. El atlas es de solo lectura y no envía comandos a la radio.|Seleziona un comando o cerca una funzione. L’atlante è di sola lettura e non invia comandi alla radio.|Seleciona um controlo ou pesquisa uma função. O atlas é só de leitura e não envia comandos para o rádio.|Selecteer een bediening of zoek een functie. De atlas is alleen-lezen en stuurt geen opdrachten naar de radio.|Выберите элемент управления или найдите функцию. Атлас доступен только для чтения и не отправляет команды на радио.|选择面板控件或搜索功能。图解仅供查看，不会向电台发送指令。|パネルの操作部を選ぶか機能を検索してください。ガイドは読み取り専用で、無線機にコマンドを送りません。');
row('Symulator ekranu i diod','Display and indicator simulator|Anzeige- und LED-Simulator|Simulateur d’écran et de voyants|Simulador de pantalla e indicadores|Simulatore di display e spie|Simulador do ecrã e indicadores|Scherm- en indicatorsimulator|Симулятор дисплея и индикаторов|显示屏与指示灯模拟器|画面とインジケーターのシミュレーター');
row('Odczyt','Readback|Auslesung|Lecture|Lectura|Lettura|Leitura|Uitlezing|Считано|读取值|読み取り値');
row('Zależne od funkcji i profilu','Depends on the function and profile|Abhängig von Funktion und Profil|Dépend de la fonction et du profil|Depende de la función y del perfil|Dipende dalla funzione e dal profilo|Depende da função e do perfil|Afhankelijk van functie en profiel|Зависит от функции и профиля|取决于功能和配置|機能とプロファイルによって異なります');
row('Dotyczy bieżącego połączenia.','Applies to the current connection.|Gilt für die aktuelle Verbindung.|Concerne la connexion actuelle.|Se aplica a la conexión actual.|Si riferisce alla connessione corrente.|Aplica-se à ligação atual.|Geldt voor de huidige verbinding.|Относится к текущему подключению.|适用于当前连接。|現在の接続に適用されます。');
row('Atlas pokazuje opisy i wcześniej odebrane dane.','The atlas shows descriptions and previously received data.|Der Atlas zeigt Beschreibungen und zuvor empfangene Daten.|L’atlas affiche des descriptions et les données déjà reçues.|El atlas muestra descripciones y datos recibidos anteriormente.|L’atlante mostra descrizioni e dati ricevuti in precedenza.|O atlas mostra descrições e dados recebidos anteriormente.|De atlas toont beschrijvingen en eerder ontvangen gegevens.|Атлас показывает описания и ранее полученные данные.|图解显示说明和之前接收的数据。|ガイドには説明と以前に受信したデータが表示されます。');
row('Otwórz','Open|Öffnen|Ouvrir|Abrir|Apri|Abrir|Openen|Открыть|打开|開く');
row('w Menu radia','in the Radio menu|im Funkmenü|dans le menu radio|en el menú de radio|nel menu radio|no menu do rádio|in het radiomenu|в меню радио|在电台菜单中|無線機メニューで');
row('Wyników','Results|Ergebnisse|Résultats|Resultados|Risultati|Resultados|Resultaten|Результаты|结果|件');
row('Aktywny profil','Active profile|Aktives Profil|Profil actif|Perfil activo|Profilo attivo|Perfil ativo|Actief profiel|Активный профиль|当前配置|現在のプロファイル');
row('Wybór portu i profilu CAT odbywa się w oknie połączenia.','Select the port and CAT profile in the connection dialog.|Port und CAT-Profil wählst du im Verbindungsfenster aus.|Choisissez le port et le profil CAT dans la fenêtre de connexion.|Elige el puerto y el perfil CAT en la ventana de conexión.|Scegli porta e profilo CAT nella finestra di connessione.|Seleciona a porta e o perfil CAT na janela de ligação.|Kies de poort en het CAT-profiel in het verbindingsvenster.|Выберите порт и профиль CAT в окне подключения.|请在连接窗口中选择端口和 CAT 配置。|接続画面でポートと CAT プロファイルを選択してください。');
row('Po utracie USB wymagane jest ponowne połączenie.','Reconnect after USB is disconnected.|Nach einer USB-Unterbrechung musst du die Verbindung erneut herstellen.|Reconnectez-vous après une déconnexion USB.|Si se pierde USB, vuelve a conectar.|Dopo una disconnessione USB, riconnetti la radio.|Após perder a ligação USB, volta a ligar.|Maak na een USB-onderbreking opnieuw verbinding.|После отключения USB подключитесь снова.|USB 连接中断后需要重新连接。|USB が切断された場合は再接続してください。');
row('PTT nie wznawia się automatycznie.','PTT does not resume automatically.|PTT wird nicht automatisch fortgesetzt.|Le PTT ne reprend pas automatiquement.|El PTT no se reanuda automáticamente.|Il PTT non riprende automaticamente.|O PTT não é retomado automaticamente.|PTT wordt niet automatisch hervat.|Передача PTT не возобновляется автоматически.|PTT 不会自动恢复。|PTT は自動で再開しません。');
row('Ustawienia urządzeń zapisują się w tej przeglądarce.','Device settings are saved in this browser.|Geräteeinstellungen werden in diesem Browser gespeichert.|Les réglages des appareils sont enregistrés dans ce navigateur.|Los ajustes de los dispositivos se guardan en este navegador.|Le impostazioni dei dispositivi vengono salvate in questo browser.|As definições dos dispositivos são guardadas neste navegador.|Apparaatinstellingen worden in deze browser opgeslagen.|Настройки устройств сохраняются в этом браузере.|设备设置保存在此浏览器中。|デバイス設定はこのブラウザーに保存されます。');
row('Odbiór RX i mikrofon USB uruchamiasz osobnymi przyciskami; wybór źródła nie rozpoczyna nadawania.','Start RX audio and the USB microphone separately; choosing a source does not transmit.|RX-Audio und USB-Mikrofon startest du getrennt. Die Auswahl einer Quelle startet keine Übertragung.|Démarrez séparément l’audio RX et le micro USB. Le choix d’une source ne lance pas l’émission.|Inicia el audio RX y el micrófono USB por separado. Elegir una fuente no transmite.|Avvia separatamente l’audio RX e il microfono USB. La scelta della sorgente non trasmette.|Inicia o áudio RX e o microfone USB separadamente. Escolher uma fonte não inicia a transmissão.|Start RX-audio en de USB-microfoon apart. Een bron kiezen start geen uitzending.|Запускайте звук RX и USB-микрофон отдельно. Выбор источника не включает передачу.|接收音频和 USB 麦克风需分别启动；选择音源不会开始发射。|受信音声と USB マイクは別々に起動します。入力の選択だけでは送信されません。');
row('Mikrofon i wyjście USB do nadawania','Microphone and USB output for transmission|Mikrofon und USB-Ausgang für die Übertragung|Micro et sortie USB pour l’émission|Micrófono y salida USB para transmitir|Microfono e uscita USB per la trasmissione|Microfone e saída USB para transmissão|Microfoon en USB-uitgang voor uitzending|Микрофон и выход USB для передачи|发射用麦克风和 USB 输出|送信用マイクと USB 出力');
row('Ustawienia urządzeń','Device settings|Geräteeinstellungen|Réglages des appareils|Ajustes de dispositivos|Impostazioni dispositivi|Definições dos dispositivos|Apparaatinstellingen|Настройки устройств|设备设置|デバイス設定');
row('Przód','Front|Vorderseite|Avant|Frontal|Parte anteriore|Frente|Voorkant|Передняя панель|正面|前面');
row('Tył','Rear|Rückseite|Arrière|Trasera|Parte posteriore|Traseira|Achterkant|Задняя панель|背面|背面');
row('Mikrofon','Microphone|Mikrofon|Microphone|Micrófono|Microfono|Microfone|Microfoon|Микрофон|麦克风|マイク');
row('Akcesoria opcjonalne','Optional accessories|Optionales Zubehör|Accessoires en option|Accesorios opcionales|Accessori opzionali|Acessórios opcionais|Optionele accessoires|Дополнительные аксессуары|可选配件|オプションアクセサリー');
row('Część radia','Radio section|Funkgeräteseite|Partie de la radio|Parte de la radio|Parte della radio|Parte do rádio|Radiodeel|Часть радио|电台部分|無線機の部分');
row('Najedź na przycisk lub gniazdo, dotknij go albo wybierz z listy.','Hover over a control or socket, tap it, or select it from the list.|Bewege den Mauszeiger über eine Taste oder Buchse, tippe darauf oder wähle sie aus der Liste.|Survolez une commande ou une prise, touchez-la ou choisissez-la dans la liste.|Pasa el cursor por un control o conector, tócalo o selecciónalo de la lista.|Passa il puntatore su un comando o una presa, toccalo oppure selezionalo dall’elenco.|Passa o cursor sobre um controlo ou conector, toca-lhe ou seleciona-o na lista.|Beweeg de aanwijzer over een bediening of aansluiting, tik erop of kies deze uit de lijst.|Наведите указатель на элемент или разъём, коснитесь его либо выберите из списка.|将鼠标悬停在控件或插孔上，点击它，或从列表中选择。|操作部や端子にカーソルを合わせるか、タップするか、リストから選択してください。');
row('Wybierz z listy tekstowej','Choose from the text list|Aus der Textliste auswählen|Choisir dans la liste textuelle|Elegir de la lista de texto|Scegli dall’elenco testuale|Escolher na lista de texto|Kies uit de tekstlijst|Выбрать из текстового списка|从文本列表中选择|テキスト一覧から選択');
row('Wybierz element radia','Select a radio control|Bedienelement auswählen|Choisir un élément de la radio|Seleccionar un control de la radio|Seleziona un comando radio|Selecionar um controlo do rádio|Selecteer een radiobediening|Выберите элемент радио|选择电台控件|無線機の操作部を選択');
row('Brak bezpośredniego elementu na tym schemacie','No direct control on this diagram|Kein direktes Bedienelement in dieser Ansicht|Aucun élément direct sur ce schéma|No hay un control directo en este esquema|Nessun comando diretto in questo schema|Não há controlo direto neste esquema|Geen directe bediening in dit schema|На схеме нет отдельного элемента управления|此示意图中没有对应的直接控件|この図に直接対応する操作部はありません');
row('Funkcja może znajdować się w menu LCD lub należeć do aplikacji. Nie przypisujemy jej zgadywanego przycisku.','The function may be in the LCD menu or belong to the app. No control is assigned by guesswork.|Die Funktion kann im LCD-Menü liegen oder zur App gehören. Es wird keine Taste geraten.|La fonction peut se trouver dans le menu LCD ou dans l’application. Aucun bouton n’est attribué au hasard.|La función puede estar en el menú LCD o pertenecer a la aplicación. No se asigna un botón por conjetura.|La funzione può trovarsi nel menu LCD o appartenere all’app. Non associamo tasti per supposizione.|A função pode estar no menu LCD ou pertencer à aplicação. Não se atribui um botão por suposição.|De functie kan in het LCD-menu staan of bij de app horen. Er wordt geen bediening geraden.|Функция может находиться в меню LCD или относиться к приложению. Кнопка не назначается наугад.|该功能可能位于 LCD 菜单中或属于应用程序。我们不会猜测对应按钮。|機能は LCD メニュー内かアプリ側にある可能性があります。推測でボタンを割り当てません。');
row('WYBRANY ELEMENT','SELECTED ITEM|AUSGEWÄHLTES ELEMENT|ÉLÉMENT SÉLECTIONNÉ|ELEMENTO SELECCIONADO|ELEMENTO SELEZIONATO|ELEMENTO SELECIONADO|GESELECTEERD ITEM|ВЫБРАННЫЙ ЭЛЕМЕНТ|已选项目|選択中の項目');
row('Pokaż opis','Show description|Beschreibung anzeigen|Afficher la description|Mostrar descripción|Mostra descrizione|Mostrar descrição|Beschrijving tonen|Показать описание|显示说明|説明を表示');
const reviewed = Object.fromEntries(
  Object.entries({ ...dashboardMessages, ...memoryMessages }).map(([source, values]) => [source, values.split('|')])
);

export function t(source: string) {
  const index = languages.findIndex(([code]) => code === language.code);
  if (index <= 0) return source;
  return messages[source]?.[index] ?? reviewed[source]?.[index - 1]
    ?? (Object.hasOwn(activeLocale.ui, source) ? activeLocale.ui[source] : source);
}

export function tCatalogue(source: string) {
  return Object.hasOwn(activeLocale.catalog, source) ? activeLocale.catalog[source] : source;
}
