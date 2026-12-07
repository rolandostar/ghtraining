#define WIN32_LEAN_AND_MEAN
#include <winsock2.h>
#include <ws2tcpip.h>
#include <windows.h>
#include <winhttp.h>
#include <shlobj.h>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <cstdint>
#include <ctime>
#include <string>
#include <vector>
#include <map>
#include <algorithm>
#include <filesystem>

static bool ReadEntireFile(const std::string& path, std::string& out);

static HMODULE g_hSelf = NULL;
static volatile LONG g_bStop = 0;
static HANDLE g_hWatcherThread = NULL;
static HANDLE g_hHttpThread = NULL;
static CRITICAL_SECTION g_cs;

static const char* kAsiVersion = "1.0.0";

struct InstalledSong {
    std::string song_key;
    std::string title;
    std::string artist;
    std::string folder;
};

struct SharedState {
    std::string baseDir;
    std::string webDir;
    std::string dumpsDir;
    std::string statePath;
    std::string logPath;
    std::string histPath;
    std::string gameIni;
    int port = 8765;
    int pollMs = 400;
    bool onlyGuitar = true;

    std::string curState = "idle";
    std::string curTitle;
    std::string curArtist;
    std::string curDiff;
    std::string curPart;
    int lastWrittenCmdId = 0;
    int lastAckCmdId = 0;
    std::string lastAckStatus;

    std::string catalogHash;
    std::string installedSongsJson = "[]";
    std::map<std::string, std::string> modFolders;
    std::vector<std::string> recentRunsJson;
    int runSeq = 0;

    bool checkForUpdates = true;
    std::string assetsUrl = "https://rolandostar.github.io/ghtraining";
    std::string currentVersion = "1.0.0";
    std::string latestVersion;
    std::string updateNotes;
    std::string minAsiVersion;
    std::string modDownloadUrl;
    std::string remoteManifestJson;
    bool updateAvailable = false;
    bool asiUpdateRequired = false;
};

static SharedState g_st;

static std::string Trim(const std::string& s) {
    size_t a = 0;
    while (a < s.size() && (s[a] == ' ' || s[a] == '\t' || s[a] == '\r' || s[a] == '\n')) a++;
    size_t b = s.size();
    while (b > a && (s[b - 1] == ' ' || s[b - 1] == '\t' || s[b - 1] == '\r' || s[b - 1] == '\n')) b--;
    return s.substr(a, b - a);
}

static std::string ToUpperAscii(const std::string& s) {
    std::string out = s;
    for (char& c : out) {
        if (c >= 'a' && c <= 'z') c = (char)(c - 'a' + 'A');
    }
    return out;
}

static std::string ToLowerAscii(const std::string& s) {
    std::string out = s;
    for (char& c : out) {
        if (c >= 'A' && c <= 'Z') c = (char)(c - 'A' + 'a');
    }
    return out;
}

static std::string JsonEscape(const std::string& s) {
    std::string out;
    out.reserve(s.size() + 8);
    for (unsigned char c : s) {
        if (c == '"') out += "\\\"";
        else if (c == '\\') out += "\\\\";
        else if (c == '\b') out += "\\b";
        else if (c == '\f') out += "\\f";
        else if (c == '\n') out += "\\n";
        else if (c == '\r') out += "\\r";
        else if (c == '\t') out += "\\t";
        else if (c < 0x20) {
            char buf[8];
            std::snprintf(buf, sizeof(buf), "\\u%04x", c);
            out += buf;
        } else {
            out.push_back((char)c);
        }
    }
    return out;
}

static void TrimLogIfOversized(const std::string& logPath, size_t maxBytes = 256 * 1024) {
    std::string data;
    if (!ReadEntireFile(logPath, data) || data.size() <= maxBytes) return;
    size_t keep = maxBytes / 2;
    size_t cut = data.size() - keep;
    size_t nl = data.find('\n', cut);
    if (nl != std::string::npos && nl + 1 < data.size()) cut = nl + 1;
    FILE* f = std::fopen(logPath.c_str(), "wb");
    if (!f) return;
    std::fwrite(data.data() + cut, 1, data.size() - cut, f);
    std::fclose(f);
}

static void AppendLog(const std::string& logPath, const std::string& line) {
    FILE* f = std::fopen(logPath.c_str(), "ab");
    if (!f) return;
    SYSTEMTIME st;
    GetLocalTime(&st);
    std::fprintf(f, "[%04d-%02d-%02d %02d:%02d:%02d] %s\r\n",
                 st.wYear, st.wMonth, st.wDay, st.wHour, st.wMinute, st.wSecond, line.c_str());
    std::fclose(f);
}

static bool JsonExtractString(const std::string& json, const std::string& key, std::string& outVal) {
    std::string needle = "\"" + key + "\"";
    size_t pos = json.find(needle);
    if (pos == std::string::npos) return false;
    pos = json.find(':', pos + needle.size());
    if (pos == std::string::npos) return false;
    pos++;
    while (pos < json.size() && (json[pos] == ' ' || json[pos] == '\t' || json[pos] == '\r' || json[pos] == '\n')) pos++;
    if (pos >= json.size() || json[pos] != '"') return false;
    pos++;
    std::string res;
    bool esc = false;
    for (size_t i = pos; i < json.size(); ++i) {
        char c = json[i];
        if (esc) {
            if (c == 'n') res.push_back('\n');
            else if (c == 'r') res.push_back('\r');
            else if (c == 't') res.push_back('\t');
            else res.push_back(c);
            esc = false;
        } else if (c == '\\') {
            esc = true;
        } else if (c == '"') {
            outVal = res;
            return true;
        } else {
            res.push_back(c);
        }
    }
    return false;
}

static std::string StripRichTags(const std::string& s) {
    std::string out;
    out.reserve(s.size());
    bool inTag = false;
    for (char c : s) {
        if (c == '<') { inTag = true; continue; }
        if (c == '>' && inTag) { inTag = false; continue; }
        if (!inTag) out.push_back(c);
    }
    return Trim(out);
}

static std::string StripParens(const std::string& s) {
    std::string out;
    out.reserve(s.size());
    int depth = 0;
    for (char c : s) {
        if (c == '(' || c == '[') { depth++; continue; }
        if ((c == ')' || c == ']') && depth > 0) { depth--; continue; }
        if (depth == 0) out.push_back(c);
    }
    return Trim(out);
}

static std::string AlnumLowerAscii(const std::string& s) {
    std::string out;
    out.reserve(s.size());
    for (unsigned char c : s) {
        if (c >= 'A' && c <= 'Z') out.push_back((char)(c - 'A' + 'a'));
        else if ((c >= 'a' && c <= 'z') || (c >= '0' && c <= '9')) out.push_back((char)c);
    }
    return out;
}

static bool ParseSongIni(const std::string& path, std::string& outChecksum, std::string& outTitle, std::string& outArtist) {
    std::string raw;
    if (!ReadEntireFile(path, raw) || raw.empty()) return false;

    // Strip UTF-8 BOM (EF BB BF) or convert simple UTF-16LE BOM (FF FE) to ASCII/UTF-8
    std::string text;
    if (raw.size() >= 3 && (unsigned char)raw[0] == 0xEF && (unsigned char)raw[1] == 0xBB && (unsigned char)raw[2] == 0xBF) {
        text = raw.substr(3);
    } else if (raw.size() >= 2 && (unsigned char)raw[0] == 0xFF && (unsigned char)raw[1] == 0xFE) {
        text.reserve(raw.size() / 2);
        for (size_t i = 2; i + 1 < raw.size(); i += 2) {
            if (raw[i + 1] == 0) text.push_back(raw[i]);
        }
    } else {
        text = raw;
    }

    bool inSongInfo = false;
    bool inChSong = false;
    std::string chName, chArtist;
    size_t pos = 0;
    while (pos < text.size()) {
        size_t nl = text.find('\n', pos);
        std::string line = (nl == std::string::npos) ? text.substr(pos) : text.substr(pos, nl - pos);
        pos = (nl == std::string::npos) ? text.size() : nl + 1;
        line = Trim(line);
        if (line.empty() || line[0] == ';' || line[0] == '#') continue;
        if (line.front() == '[' && line.back() == ']') {
            std::string sec = ToLowerAscii(Trim(line.substr(1, line.size() - 2)));
            inSongInfo = (sec == "songinfo");
            inChSong = (sec == "song");
            continue;
        }
        if (!inSongInfo && !inChSong) continue;
        size_t eq = line.find('=');
        if (eq == std::string::npos) continue;
        std::string k = ToLowerAscii(Trim(line.substr(0, eq)));
        std::string v = Trim(line.substr(eq + 1));
        if (v.size() >= 2 && v.front() == '"' && v.back() == '"') {
            v = v.substr(1, v.size() - 2);
        }
        if (inSongInfo) {
            if (k == "checksum") outChecksum = v;
            else if (k == "title") outTitle = v;
            else if (k == "artist") outArtist = v;
        } else if (inChSong) {
            if (k == "name") chName = StripRichTags(v);
            else if (k == "artist") chArtist = StripRichTags(v);
        }
    }
    if (!outChecksum.empty() && !outTitle.empty()) return true;
    if (!chName.empty()) {
        // Clone Hero song.ini ([song] section): synthesize deterministic key from folder path
        uint64_t h = 14695981039346656037ULL;
        std::string lowPath = ToLowerAscii(path);
        for (unsigned char c : lowPath) {
            h ^= (uint64_t)c;
            h *= 1099511628211ULL;
        }
        char hexKey[32];
        std::snprintf(hexKey, sizeof(hexKey), "ch_%08x", (unsigned int)(h & 0xFFFFFFFFULL));
        outChecksum = hexKey;
        outTitle = chName;
        outArtist = chArtist;
        return true;
    }
    return false;
}

static void ScanModsDirRecursive(const std::string& dir, std::vector<InstalledSong>& out, int /*unused*/) {
    namespace fs = std::filesystem;
    std::error_code ec;
    fs::recursive_directory_iterator it(dir, fs::directory_options::skip_permission_denied, ec);
    fs::recursive_directory_iterator end;
    for (; !ec && it != end; it.increment(ec)) {
        if (ec) { ec.clear(); continue; }
        if (!it->is_regular_file(ec)) continue;
        std::string fname = ToLowerAscii(it->path().filename().string());
        if (fname != "song.ini") continue;
        std::string ck, tl, ar;
        if (ParseSongIni(it->path().string(), ck, tl, ar)) {
            InstalledSong s;
            s.song_key = ck;
            s.title = tl;
            s.artist = ar;
            s.folder = it->path().parent_path().string();
            out.push_back(s);
        }
    }
}

static std::string ComputeCatalogHashAndJson(std::vector<InstalledSong>& songs, std::string& outJson) {
    std::sort(songs.begin(), songs.end(), [](const InstalledSong& a, const InstalledSong& b) {
        return ToLowerAscii(a.song_key) < ToLowerAscii(b.song_key);
    });
    std::vector<InstalledSong> uniq;
    uniq.reserve(songs.size());
    std::string prevKey;
    for (const auto& s : songs) {
        std::string lk = ToLowerAscii(s.song_key);
        if (lk != prevKey) {
            uniq.push_back(s);
            prevKey = lk;
        }
    }
    songs.swap(uniq);

    uint64_t h = 14695981039346656037ULL;
    auto feed = [&](const std::string& str) {
        for (unsigned char c : str) {
            h ^= (uint64_t)c;
            h *= 1099511628211ULL;
        }
        h ^= (uint64_t)'|';
        h *= 1099511628211ULL;
    };

    outJson.clear();
    outJson.reserve(songs.size() * 96 + 16);
    outJson += "[";
    for (size_t i = 0; i < songs.size(); ++i) {
        feed(ToLowerAscii(songs[i].song_key));
        feed(songs[i].title);
        feed(songs[i].artist);
        if (i > 0) outJson += ",";
        outJson += "{\"song_key\":\"" + JsonEscape(songs[i].song_key) +
                   "\",\"title\":\"" + JsonEscape(songs[i].title) +
                   "\",\"artist\":\"" + JsonEscape(songs[i].artist) + "\"}";
    }
    outJson += "]";

    char buf[64];
    std::snprintf(buf, sizeof(buf), "v1:%u:%016llx", (unsigned)songs.size(), (unsigned long long)h);
    return std::string(buf);
}

static bool ParseRunLine(const std::string& raw, std::map<std::string, std::string>& kv) {
    const std::string marker = "[GHTRAINING_RUN]";
    size_t pos = raw.find(marker);
    if (pos == std::string::npos) return false;
    std::string body = Trim(raw.substr(pos + marker.size()));
    size_t start = 0;
    while (start <= body.size()) {
        size_t bar = body.find('|', start);
        std::string seg = (bar == std::string::npos) ? body.substr(start) : body.substr(start, bar - start);
        size_t eq = seg.find('=');
        if (eq != std::string::npos) {
            kv[Trim(seg.substr(0, eq))] = Trim(seg.substr(eq + 1));
        }
        if (bar == std::string::npos) break;
        start = bar + 1;
    }
    return kv.count("title") > 0;
}

static bool ParseStatusLine(const std::string& raw, std::map<std::string, std::string>& kv) {
    const std::string marker = "[GHTRAINING_STATUS]";
    size_t pos = raw.find(marker);
    if (pos == std::string::npos) return false;
    std::string body = Trim(raw.substr(pos + marker.size()));
    size_t start = 0;
    while (start <= body.size()) {
        size_t bar = body.find('|', start);
        std::string seg = (bar == std::string::npos) ? body.substr(start) : body.substr(start, bar - start);
        size_t eq = seg.find('=');
        if (eq != std::string::npos) {
            kv[Trim(seg.substr(0, eq))] = Trim(seg.substr(eq + 1));
        }
        if (bar == std::string::npos) break;
        start = bar + 1;
    }
    return kv.count("state") > 0;
}

static std::string FindGHWTDEIni(const std::string& baseDir) {
    char docs[MAX_PATH] = {0};
    if (SUCCEEDED(SHGetFolderPathA(NULL, CSIDL_PERSONAL, NULL, SHGFP_TYPE_CURRENT, docs))) {
        std::string p = std::string(docs) + "\\My Games\\Guitar Hero World Tour Definitive Edition\\GHWTDE.ini";
        if (GetFileAttributesA(p.c_str()) != INVALID_FILE_ATTRIBUTES) return p;
    }
    std::string local = baseDir + "\\GHWTDE.ini";
    if (GetFileAttributesA(local.c_str()) != INVALID_FILE_ATTRIBUTES) return local;
    if (docs[0]) {
        return std::string(docs) + "\\My Games\\Guitar Hero World Tour Definitive Edition\\GHWTDE.ini";
    }
    return local;
}

static bool ReadEntireFile(const std::string& path, std::string& out) {
    FILE* f = std::fopen(path.c_str(), "rb");
    if (!f) return false;
    std::fseek(f, 0, SEEK_END);
    long sz = std::ftell(f);
    std::fseek(f, 0, SEEK_SET);
    if (sz < 0 || sz > 32 * 1024 * 1024) {
        std::fclose(f);
        return false;
    }
    out.resize((size_t)sz);
    if (sz > 0) {
        size_t rd = std::fread(&out[0], 1, (size_t)sz, f);
        out.resize(rd);
    }
    std::fclose(f);
    return true;
}

static bool WriteFileAtomic(const std::string& path, const std::string& content) {
    std::string tmp = path + ".tmp";
    FILE* f = std::fopen(tmp.c_str(), "wb");
    if (!f) return false;
    bool ok = (content.empty() || std::fwrite(content.data(), 1, content.size(), f) == content.size());
    std::fclose(f);
    if (!ok) {
        DeleteFileA(tmp.c_str());
        return false;
    }
    return MoveFileExA(tmp.c_str(), path.c_str(), MOVEFILE_REPLACE_EXISTING) != 0;
}

static std::wstring ToWide(const std::string& s) {
    if (s.empty()) return L"";
    int n = MultiByteToWideChar(CP_UTF8, 0, s.c_str(), (int)s.size(), NULL, 0);
    std::wstring w(n, L'\0');
    MultiByteToWideChar(CP_UTF8, 0, s.c_str(), (int)s.size(), &w[0], n);
    return w;
}

static bool HttpGetWinHttp(const std::string& fullUrl, std::string& outBody) {
    outBody.clear();
    std::wstring wUrl = ToWide(fullUrl);
    URL_COMPONENTSW uc = {};
    uc.dwStructSize = sizeof(uc);
    wchar_t hostBuf[256] = {0};
    wchar_t pathBuf[1024] = {0};
    uc.lpszHostName = hostBuf;
    uc.dwHostNameLength = 256;
    uc.lpszUrlPath = pathBuf;
    uc.dwUrlPathLength = 1024;
    if (!WinHttpCrackUrl(wUrl.c_str(), (DWORD)wUrl.size(), 0, &uc)) return false;

    HINTERNET hSession = WinHttpOpen(L"GHTrainingUpdater/3.1", WINHTTP_ACCESS_TYPE_DEFAULT_PROXY,
                                     WINHTTP_NO_PROXY_NAME, WINHTTP_NO_PROXY_BYPASS, 0);
    if (!hSession) return false;
    WinHttpSetTimeouts(hSession, 4000, 4000, 10000, 10000);

    HINTERNET hConnect = WinHttpConnect(hSession, hostBuf, uc.nPort, 0);
    if (!hConnect) {
        WinHttpCloseHandle(hSession);
        return false;
    }
    DWORD flags = (uc.nScheme == INTERNET_SCHEME_HTTPS) ? WINHTTP_FLAG_SECURE : 0;
    HINTERNET hRequest = WinHttpOpenRequest(hConnect, L"GET", pathBuf, NULL,
                                            WINHTTP_NO_REFERER, WINHTTP_DEFAULT_ACCEPT_TYPES, flags);
    if (!hRequest) {
        WinHttpCloseHandle(hConnect);
        WinHttpCloseHandle(hSession);
        return false;
    }

    bool ok = false;
    if (WinHttpSendRequest(hRequest, WINHTTP_NO_ADDITIONAL_HEADERS, 0, WINHTTP_NO_REQUEST_DATA, 0, 0, 0) &&
        WinHttpReceiveResponse(hRequest, NULL)) {
        DWORD status = 0, sz = sizeof(status);
        WinHttpQueryHeaders(hRequest, WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
                            WINHTTP_HEADER_NAME_BY_INDEX, &status, &sz, WINHTTP_NO_HEADER_INDEX);
        if (status >= 200 && status < 300) {
            DWORD avail = 0;
            while (WinHttpQueryDataAvailable(hRequest, &avail) && avail > 0) {
                std::string chunk(avail, '\0');
                DWORD rd = 0;
                if (WinHttpReadData(hRequest, &chunk[0], avail, &rd) && rd > 0) {
                    outBody.append(chunk.data(), rd);
                } else break;
            }
            ok = true;
        }
    }
    WinHttpCloseHandle(hRequest);
    WinHttpCloseHandle(hConnect);
    WinHttpCloseHandle(hSession);
    return ok;
}

static bool JsonExtractStringArray(const std::string& json, const std::string& key, std::vector<std::string>& out) {
    out.clear();
    std::string needle = "\"" + key + "\"";
    size_t pos = json.find(needle);
    if (pos == std::string::npos) return false;
    pos = json.find('[', pos + needle.size());
    if (pos == std::string::npos) return false;
    size_t end = json.find(']', pos);
    if (end == std::string::npos) return false;
    size_t i = pos + 1;
    while (i < end) {
        size_t q1 = json.find('"', i);
        if (q1 == std::string::npos || q1 >= end) break;
        size_t q2 = q1 + 1;
        std::string item;
        while (q2 < end) {
            if (json[q2] == '\\' && q2 + 1 < end) {
                item.push_back(json[q2 + 1]);
                q2 += 2;
            } else if (json[q2] == '"') {
                break;
            } else {
                item.push_back(json[q2]);
                q2++;
            }
        }
        if (!item.empty()) out.push_back(item);
        i = q2 + 1;
    }
    return !out.empty();
}

static void EnsureParentDirs(const std::string& filePath) {
    for (size_t i = 0; i < filePath.size(); ++i) {
        if (filePath[i] == '\\' && i > 2) {
            CreateDirectoryA(filePath.substr(0, i).c_str(), NULL);
        }
    }
}

static bool SemverLess(const std::string& a, const std::string& b) {
    int a1 = 0, a2 = 0, a3 = 0;
    int b1 = 0, b2 = 0, b3 = 0;
    std::sscanf(a.c_str(), "%d.%d.%d", &a1, &a2, &a3);
    std::sscanf(b.c_str(), "%d.%d.%d", &b1, &b2, &b3);
    if (a1 != b1) return a1 < b1;
    if (a2 != b2) return a2 < b2;
    return a3 < b3;
}

static std::string UrlDecode(const std::string& s) {
    std::string out;
    out.reserve(s.size());
    for (size_t i = 0; i < s.size(); ++i) {
        if (s[i] == '%' && i + 2 < s.size()) {
            char hex[3] = { s[i + 1], s[i + 2], 0 };
            char* endp = NULL;
            long v = std::strtol(hex, &endp, 16);
            if (endp == hex + 2) {
                out.push_back((char)v);
                i += 2;
                continue;
            }
        } else if (s[i] == '+') {
            out.push_back(' ');
            continue;
        }
        out.push_back(s[i]);
    }
    return out;
}

static bool FindChartFileInDir(const std::string& dir, const std::string& keyLower, std::string& outPath, std::string& outFmt) {
    // 1. Clone Hero notes.chart / notes.mid first if present directly in song folder
    std::string chChart = dir + "\\notes.chart";
    if (GetFileAttributesA(chChart.c_str()) != INVALID_FILE_ATTRIBUTES) {
        outPath = chChart;
        outFmt = "chart";
        return true;
    }
    std::string chMid = dir + "\\notes.mid";
    if (GetFileAttributesA(chMid.c_str()) != INVALID_FILE_ATTRIBUTES) {
        outPath = chMid;
        outFmt = "mid";
        return true;
    }
    // 2. Exact GHWT:DE pak/qb names
    std::string candidates[4] = {
        dir + "\\a" + keyLower + "_song.pak.xen",
        dir + "\\" + keyLower + "_song.pak.xen",
        dir + "\\" + keyLower + ".mid.qb.xen",
        dir + "\\" + keyLower + "_song.qb.xen"
    };
    for (int i = 0; i < 4; ++i) {
        if (GetFileAttributesA(candidates[i].c_str()) != INVALID_FILE_ATTRIBUTES) {
            outPath = candidates[i];
            outFmt = (i < 2) ? "pak" : "qb";
            return true;
        }
    }
    // 2. Wildcard fallback for *_song.pak.xen or *.mid.qb.xen
    WIN32_FIND_DATAA fd;
    HANDLE hFind = FindFirstFileA((dir + "\\*").c_str(), &fd);
    if (hFind == INVALID_HANDLE_VALUE) return false;
    std::string qbFallback;
    do {
        if (fd.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) continue;
        std::string name = ToLowerAscii(fd.cFileName);
        if (name.size() > 13 && name.rfind("_song.pak.xen") == name.size() - 13) {
            outPath = dir + "\\" + fd.cFileName;
            outFmt = "pak";
            FindClose(hFind);
            return true;
        }
        if (qbFallback.empty() && name.size() > 11 && name.rfind(".mid.qb.xen") == name.size() - 11) {
            qbFallback = dir + "\\" + fd.cFileName;
        }
    } while (FindNextFileA(hFind, &fd));
    FindClose(hFind);
    if (!qbFallback.empty()) {
        outPath = qbFallback;
        outFmt = "qb";
        return true;
    }
    return false;
}

static void CheckForAssetUpdatesOnce() {
    EnterCriticalSection(&g_cs);
    bool enabled = g_st.checkForUpdates;
    std::string baseUrl = g_st.assetsUrl;
    std::string webDir = g_st.webDir;
    std::string logPath = g_st.logPath;
    LeaveCriticalSection(&g_cs);

    if (!enabled || baseUrl.empty()) return;
    while (!baseUrl.empty() && baseUrl.back() == '/') baseUrl.pop_back();

    std::string localManifest, localVer = "3.1.0";
    if (ReadEntireFile(webDir + "\\manifest.json", localManifest)) {
        JsonExtractString(localManifest, "version", localVer);
    }

    std::string remoteBody;
    if (!HttpGetWinHttp(baseUrl + "/manifest.json", remoteBody)) {
        AppendLog(logPath, "UPDATE CHECK: offline or unreachable (" + baseUrl + ")");
        return;
    }

    std::string remoteVer, notes, minAsi, modUrl;
    if (!JsonExtractString(remoteBody, "version", remoteVer) || remoteVer.empty()) return;
    JsonExtractString(remoteBody, "notes", notes);
    JsonExtractString(remoteBody, "min_asi_version", minAsi);
    JsonExtractString(remoteBody, "mod_download_url", modUrl);

    bool asiReq = (!minAsi.empty() && SemverLess(kAsiVersion, minAsi));

    EnterCriticalSection(&g_cs);
    g_st.currentVersion = localVer;
    g_st.latestVersion = remoteVer;
    g_st.updateNotes = notes;
    g_st.minAsiVersion = minAsi;
    g_st.modDownloadUrl = modUrl;
    g_st.asiUpdateRequired = asiReq;
    g_st.remoteManifestJson = remoteBody;
    g_st.updateAvailable = (remoteVer != localVer);
    LeaveCriticalSection(&g_cs);

    AppendLog(logPath, std::string("UPDATE CHECK: local=") + localVer + " remote=" + remoteVer +
                       " asi=" + kAsiVersion + (asiReq ? (" [REQUIRES ASI " + minAsi + "]") :
                       (remoteVer != localVer ? " [UPDATE AVAILABLE]" : " [UP TO DATE]")));
}

static bool ApplyPendingAssetUpdate(std::string& outErr, std::string& outNewVer, bool& outAsiBlocked) {
    outAsiBlocked = false;
    EnterCriticalSection(&g_cs);
    std::string baseUrl = g_st.assetsUrl;
    std::string webDir = g_st.webDir;
    std::string manifestJson = g_st.remoteManifestJson;
    std::string logPath = g_st.logPath;
    LeaveCriticalSection(&g_cs);

    if (baseUrl.empty()) {
        outErr = "AssetsUrl not configured";
        return false;
    }
    while (!baseUrl.empty() && baseUrl.back() == '/') baseUrl.pop_back();

    if (manifestJson.empty()) {
        if (!HttpGetWinHttp(baseUrl + "/manifest.json", manifestJson)) {
            outErr = "Could not fetch remote manifest.json";
            return false;
        }
    }

    std::string minAsi;
    JsonExtractString(manifestJson, "min_asi_version", minAsi);
    if (!minAsi.empty() && SemverLess(kAsiVersion, minAsi)) {
        outAsiBlocked = true;
        outErr = "This update requires GHTrainingSubmitter.asi v" + minAsi + " (installed: v" + kAsiVersion + "). Please download the full mod release.";
        return false;
    }

    std::vector<std::string> files;
    if (!JsonExtractStringArray(manifestJson, "files", files)) {
        outErr = "Remote manifest has no files list";
        return false;
    }
    JsonExtractString(manifestJson, "version", outNewVer);

    for (const auto& rel : files) {
        if (rel.find("..") != std::string::npos || rel.empty() || rel[0] == '/' || rel[0] == '\\') {
            outErr = "Unsafe path in manifest: " + rel;
            return false;
        }
        std::string data;
        if (!HttpGetWinHttp(baseUrl + "/" + rel, data)) {
            outErr = "Failed to download: " + rel;
            return false;
        }
        std::string winRel = rel;
        for (char& c : winRel) if (c == '/') c = '\\';
        std::string dst = webDir + "\\" + winRel;
        EnsureParentDirs(dst);
        if (!WriteFileAtomic(dst, data)) {
            outErr = "Failed to write: " + rel;
            return false;
        }
    }

    EnsureParentDirs(webDir + "\\manifest.json");
    WriteFileAtomic(webDir + "\\manifest.json", manifestJson);

    EnterCriticalSection(&g_cs);
    g_st.currentVersion = outNewVer;
    g_st.latestVersion = outNewVer;
    g_st.updateAvailable = false;
    LeaveCriticalSection(&g_cs);

    AppendLog(logPath, "UPDATE APPLIED -> v" + outNewVer + " (" + std::to_string(files.size()) + " files)");
    return true;
}

static std::string MimeForPath(const std::string& p) {
    std::string low = ToLowerAscii(p);
    auto endsWith = [&](const std::string& ext) {
        return low.size() >= ext.size() && low.compare(low.size() - ext.size(), ext.size(), ext) == 0;
    };
    if (endsWith(".html") || endsWith(".htm")) return "text/html; charset=utf-8";
    if (endsWith(".js") || endsWith(".mjs")) return "application/javascript; charset=utf-8";
    if (endsWith(".css")) return "text/css; charset=utf-8";
    if (endsWith(".json")) return "application/json; charset=utf-8";
    if (endsWith(".svg")) return "image/svg+xml";
    if (endsWith(".png")) return "image/png";
    if (endsWith(".ico")) return "image/x-icon";
    if (endsWith(".woff2")) return "font/woff2";
    return "application/octet-stream";
}

static void SendAll(SOCKET s, const char* data, size_t len) {
    size_t sent = 0;
    while (sent < len) {
        int n = send(s, data + sent, (int)std::min<size_t>(len - sent, 65536), 0);
        if (n <= 0) break;
        sent += (size_t)n;
    }
}

static void SendHttp(SOCKET s, int code, const char* statusText, const std::string& contentType,
                     const std::string& body, const std::string& extraHeaders = "") {
    char hdr[512];
    std::snprintf(hdr, sizeof(hdr),
        "HTTP/1.1 %d %s\r\n"
        "Content-Type: %s\r\n"
        "Content-Length: %u\r\n"
        "Access-Control-Allow-Origin: *\r\n"
        "Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n"
        "Access-Control-Allow-Headers: Content-Type\r\n"
        "Access-Control-Allow-Private-Network: true\r\n"
        "Connection: close\r\n%s\r\n",
        code, statusText, contentType.c_str(), (unsigned)body.size(), extraHeaders.c_str());
    SendAll(s, hdr, std::strlen(hdr));
    if (!body.empty()) SendAll(s, body.data(), body.size());
}

static void HandleHttpClient(SOCKET client) {
    DWORD rcvTimeout = 3000;
    setsockopt(client, SOL_SOCKET, SO_RCVTIMEO, (const char*)&rcvTimeout, sizeof(rcvTimeout));

    std::string req;
    req.reserve(4096);
    char buf[4096];
    size_t headerEnd = std::string::npos;
    size_t contentLen = 0;

    while (req.size() < 4 * 1024 * 1024) {
        int n = recv(client, buf, sizeof(buf), 0);
        if (n <= 0) break;
        req.append(buf, (size_t)n);
        if (headerEnd == std::string::npos) {
            headerEnd = req.find("\r\n\r\n");
            if (headerEnd != std::string::npos) {
                std::string hdrLower = ToLowerAscii(req.substr(0, headerEnd));
                size_t clPos = hdrLower.find("content-length:");
                if (clPos != std::string::npos) {
                    contentLen = (size_t)std::strtoul(hdrLower.c_str() + clPos + 15, NULL, 10);
                }
            }
        }
        if (headerEnd != std::string::npos && req.size() >= headerEnd + 4 + contentLen) {
            break;
        }
    }

    if (headerEnd == std::string::npos) {
        closesocket(client);
        return;
    }

    size_t lineEnd = req.find("\r\n");
    std::string reqLine = req.substr(0, lineEnd);
    size_t sp1 = reqLine.find(' ');
    size_t sp2 = (sp1 != std::string::npos) ? reqLine.find(' ', sp1 + 1) : std::string::npos;
    if (sp1 == std::string::npos || sp2 == std::string::npos) {
        SendHttp(client, 400, "Bad Request", "text/plain", "Bad Request");
        closesocket(client);
        return;
    }

    std::string method = reqLine.substr(0, sp1);
    std::string rawPath = reqLine.substr(sp1 + 1, sp2 - sp1 - 1);
    size_t qpos = rawPath.find('?');
    std::string path = (qpos == std::string::npos) ? rawPath : rawPath.substr(0, qpos);
    std::string body = (headerEnd + 4 <= req.size()) ? req.substr(headerEnd + 4, contentLen) : "";

    if (method == "OPTIONS") {
        SendHttp(client, 204, "No Content", "text/plain", "");
        closesocket(client);
        return;
    }

    if (method == "GET" && path == "/api/local/game") {
        std::string json;
        EnterCriticalSection(&g_cs);
        json = "{\"online\":true"
               ",\"asi_version\":\"" + std::string(kAsiVersion) + "\"" +
               ",\"status\":\"" + JsonEscape(g_st.curState) + "\"" +
               ",\"title\":\"" + JsonEscape(g_st.curTitle) + "\"" +
               ",\"artist\":\"" + JsonEscape(g_st.curArtist) + "\"" +
               ",\"difficulty\":\"" + JsonEscape(g_st.curDiff) + "\"" +
               ",\"part\":\"" + JsonEscape(g_st.curPart) + "\"" +
               ",\"ack_cmd_id\":" + std::to_string(g_st.lastAckCmdId) +
               ",\"ack_status\":\"" + JsonEscape(g_st.lastAckStatus) + "\"" +
               ",\"catalog_hash\":\"" + JsonEscape(g_st.catalogHash) + "\"" +
               ",\"installed_songs\":" + g_st.installedSongsJson +
               ",\"update\":{\"available\":" + (g_st.updateAvailable ? "true" : "false") +
               ",\"current_version\":\"" + JsonEscape(g_st.currentVersion) + "\"" +
               ",\"latest_version\":\"" + JsonEscape(g_st.latestVersion) + "\"" +
               ",\"min_asi_version\":\"" + JsonEscape(g_st.minAsiVersion) + "\"" +
               ",\"asi_version\":\"" + std::string(kAsiVersion) + "\"" +
               ",\"asi_update_required\":" + (g_st.asiUpdateRequired ? "true" : "false") +
               ",\"mod_download_url\":\"" + JsonEscape(g_st.modDownloadUrl) + "\"" +
               ",\"notes\":\"" + JsonEscape(g_st.updateNotes) + "\"}" +
               ",\"recent_runs\":[";
        for (size_t i = 0; i < g_st.recentRunsJson.size(); ++i) {
            if (i > 0) json += ",";
            json += g_st.recentRunsJson[i];
        }
        json += "]}";
        LeaveCriticalSection(&g_cs);
        SendHttp(client, 200, "OK", "application/json; charset=utf-8", json, "Cache-Control: no-store\r\n");
        closesocket(client);
        return;
    }

    if (method == "GET" && path == "/api/local/state") {
        std::string stateContent;
        EnterCriticalSection(&g_cs);
        std::string sp = g_st.statePath;
        LeaveCriticalSection(&g_cs);
        if (!ReadEntireFile(sp, stateContent) || Trim(stateContent).empty()) {
            stateContent = "{}";
        }
        SendHttp(client, 200, "OK", "application/json; charset=utf-8", stateContent, "Cache-Control: no-store\r\n");
        closesocket(client);
        return;
    }

    if (method == "POST" && path == "/api/local/state") {
        EnterCriticalSection(&g_cs);
        std::string sp = g_st.statePath;
        LeaveCriticalSection(&g_cs);
        bool ok = WriteFileAtomic(sp, body);
        if (ok) {
            SendHttp(client, 200, "OK", "application/json; charset=utf-8", "{\"ok\":true}");
        } else {
            SendHttp(client, 500, "Internal Server Error", "application/json; charset=utf-8", "{\"ok\":false,\"error\":\"write failed\"}");
        }
        closesocket(client);
        return;
    }

    if (method == "POST" && path == "/api/local/play") {
        std::string songKey, songTitle, diff = "hard", part = "guitar";
        JsonExtractString(body, "song_key", songKey);
        JsonExtractString(body, "title", songTitle);
        JsonExtractString(body, "difficulty", diff);
        JsonExtractString(body, "part", part);
        if (songKey.empty() && songTitle.empty()) {
            SendHttp(client, 400, "Bad Request", "application/json; charset=utf-8", "{\"ok\":false,\"error\":\"missing song_key\"}");
            closesocket(client);
            return;
        }
        if (songKey.empty()) songKey = "title_lookup";
        if (diff.empty()) diff = "hard";
        if (part.empty()) part = "guitar";

        EnterCriticalSection(&g_cs);
        int nextId = g_st.lastWrittenCmdId + 1;
        g_st.lastWrittenCmdId = nextId;
        std::string gameIni = g_st.gameIni;
        std::string logPath = g_st.logPath;
        LeaveCriticalSection(&g_cs);

        std::string cleanTitle = StripRichTags(songTitle);
        std::string effectiveKey = songKey;
        std::string songA, songB;
        if (effectiveKey.rfind("ch_", 0) == 0 && !cleanTitle.empty()) {
            std::string noParens = StripParens(cleanTitle);
            std::string guess = AlnumLowerAscii(noParens.empty() ? cleanTitle : noParens);
            if (!guess.empty()) effectiveKey = guess.substr(0, 36);
            std::string fullAlnum = AlnumLowerAscii(cleanTitle).substr(0, 36);
            if (fullAlnum.size() > 20) {
                songA = fullAlnum.substr(0, 20);
                songB = fullAlnum.substr(20);
            } else {
                songA = fullAlnum;
                songB = "";
            }
        }
        WritePrivateProfileStringA("GHTraining", "CmdSong", effectiveKey.c_str(), gameIni.c_str());
        WritePrivateProfileStringA("GHTraining", "CmdSongA", songA.c_str(), gameIni.c_str());
        WritePrivateProfileStringA("GHTraining", "CmdSongB", songB.c_str(), gameIni.c_str());
        std::string songTitleUpper = ToUpperAscii(cleanTitle);
        std::string songTitleOrigLoc = cleanTitle.empty() ? "" : ("\\L" + cleanTitle);
        std::string songTitleUpperLoc = songTitleUpper.empty() ? "" : ("\\L" + songTitleUpper);
        WritePrivateProfileStringA("GHTraining", "CmdTitle", songTitleOrigLoc.c_str(), gameIni.c_str());
        WritePrivateProfileStringA("GHTraining", "CmdTitleLoc", songTitleUpperLoc.c_str(), gameIni.c_str());
        WritePrivateProfileStringA("GHTraining", "CmdDiff", ToLowerAscii(diff).c_str(), gameIni.c_str());
        WritePrivateProfileStringA("GHTraining", "CmdPart", part.c_str(), gameIni.c_str());
        char seqStr[32];
        std::snprintf(seqStr, sizeof(seqStr), "%d", nextId);
        WritePrivateProfileStringA("GHTraining", "CmdSeq", seqStr, gameIni.c_str());
        AppendLog(logPath, "LOCAL REMOTE PLAY id=" + std::to_string(nextId) + " song=" + songKey + " diff=" + diff);

        std::string resp = "{\"ok\":true,\"id\":" + std::to_string(nextId) + "}";
        SendHttp(client, 200, "OK", "application/json; charset=utf-8", resp);
        closesocket(client);
        return;
    }

    if (method == "GET" && path == "/api/local/chart") {
        std::string query = (qpos == std::string::npos) ? "" : rawPath.substr(qpos + 1);
        std::string keyParam;
        size_t kp = query.find("key=");
        if (kp != std::string::npos) {
            size_t kend = query.find('&', kp + 4);
            keyParam = UrlDecode(query.substr(kp + 4, kend == std::string::npos ? std::string::npos : kend - (kp + 4)));
        }
        std::string keyLower = ToLowerAscii(Trim(keyParam));
        std::string modFolder;
        EnterCriticalSection(&g_cs);
        auto it = g_st.modFolders.find(keyLower);
        if (it != g_st.modFolders.end()) modFolder = it->second;
        LeaveCriticalSection(&g_cs);

        if (keyLower.empty() || modFolder.empty()) {
            SendHttp(client, 404, "Not Found", "application/json; charset=utf-8", "{\"ok\":false,\"error\":\"song key not found in DATA/MODS\"}");
            closesocket(client);
            return;
        }

        std::string chartPath, chartFmt;
        bool found = FindChartFileInDir(modFolder + "\\Content", keyLower, chartPath, chartFmt);
        if (!found) found = FindChartFileInDir(modFolder, keyLower, chartPath, chartFmt);
        std::string chartBytes;
        if (!found || !ReadEntireFile(chartPath, chartBytes)) {
            SendHttp(client, 404, "Not Found", "application/json; charset=utf-8", "{\"ok\":false,\"error\":\"chart pak/qb not found\"}");
            closesocket(client);
            return;
        }

        std::string extra = "X-Chart-Format: " + chartFmt + "\r\nAccess-Control-Expose-Headers: X-Chart-Format\r\nCache-Control: public, max-age=86400\r\n";
        SendHttp(client, 200, "OK", "application/octet-stream", chartBytes, extra);
        closesocket(client);
        return;
    }

    if (method == "POST" && path == "/api/local/check-update") {
        CheckForAssetUpdatesOnce();
        std::string json;
        EnterCriticalSection(&g_cs);
        json = "{\"ok\":true,\"update\":{\"available\":" + std::string(g_st.updateAvailable ? "true" : "false") +
               ",\"current_version\":\"" + JsonEscape(g_st.currentVersion) + "\"" +
               ",\"latest_version\":\"" + JsonEscape(g_st.latestVersion) + "\"" +
               ",\"min_asi_version\":\"" + JsonEscape(g_st.minAsiVersion) + "\"" +
               ",\"asi_version\":\"" + std::string(kAsiVersion) + "\"" +
               ",\"asi_update_required\":" + std::string(g_st.asiUpdateRequired ? "true" : "false") +
               ",\"mod_download_url\":\"" + JsonEscape(g_st.modDownloadUrl) + "\"" +
               ",\"notes\":\"" + JsonEscape(g_st.updateNotes) + "\"}}";
        LeaveCriticalSection(&g_cs);
        SendHttp(client, 200, "OK", "application/json; charset=utf-8", json, "Cache-Control: no-store\r\n");
        closesocket(client);
        return;
    }

    if (method == "POST" && path == "/api/local/update") {
        std::string err, newVer;
        bool asiBlocked = false;
        if (ApplyPendingAssetUpdate(err, newVer, asiBlocked)) {
            SendHttp(client, 200, "OK", "application/json; charset=utf-8",
                     "{\"ok\":true,\"version\":\"" + JsonEscape(newVer) + "\"}");
        } else if (asiBlocked) {
            SendHttp(client, 409, "Conflict", "application/json; charset=utf-8",
                     "{\"ok\":false,\"asi_update_required\":true,\"error\":\"" + JsonEscape(err) + "\"}");
        } else {
            SendHttp(client, 500, "Internal Server Error", "application/json; charset=utf-8",
                     "{\"ok\":false,\"error\":\"" + JsonEscape(err) + "\"}");
        }
        closesocket(client);
        return;
    }

    // Static files from DATA\GHTRAINING\web
    if (method == "GET") {
        if (path == "/" || path.empty()) path = "/index.html";
        if (path.find("..") != std::string::npos || path.find('\\') != std::string::npos) {
            SendHttp(client, 403, "Forbidden", "text/plain", "Forbidden");
            closesocket(client);
            return;
        }
        std::string rel = path;
        for (char& c : rel) if (c == '/') c = '\\';
        EnterCriticalSection(&g_cs);
        std::string fullPath = g_st.webDir + rel;
        LeaveCriticalSection(&g_cs);

        std::string fileData;
        if (ReadEntireFile(fullPath, fileData)) {
            std::string extra = (path == "/index.html") ? "Cache-Control: no-cache\r\n" : "";
            SendHttp(client, 200, "OK", MimeForPath(fullPath), fileData, extra);
        } else {
            SendHttp(client, 404, "Not Found", "text/plain", "Not Found: " + path);
        }
        closesocket(client);
        return;
    }

    SendHttp(client, 405, "Method Not Allowed", "text/plain", "Method Not Allowed");
    closesocket(client);
}

static std::string DetectLanIp() {
    char host[256] = {0};
    if (gethostname(host, sizeof(host)) != 0) return "";
    struct addrinfo hints = {}, *res = NULL;
    hints.ai_family = AF_INET;
    hints.ai_socktype = SOCK_STREAM;
    if (getaddrinfo(host, NULL, &hints, &res) != 0 || !res) return "";
    std::string ip;
    for (struct addrinfo* p = res; p != NULL; p = p->ai_next) {
        struct sockaddr_in* sin = (struct sockaddr_in*)p->ai_addr;
        char buf[64] = {0};
        if (inet_ntop(AF_INET, &sin->sin_addr, buf, sizeof(buf))) {
            std::string cand(buf);
            if (cand.rfind("127.", 0) != 0 && cand.rfind("169.254.", 0) != 0) {
                ip = cand;
                break;
            }
        }
    }
    freeaddrinfo(res);
    return ip;
}

static DWORD WINAPI HttpServerThread(LPVOID) {
    WSADATA wsa;
    if (WSAStartup(MAKEWORD(2, 2), &wsa) != 0) {
        AppendLog(g_st.logPath, "HTTP ERROR: WSAStartup failed");
        return 1;
    }

    SOCKET listenSock = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
    if (listenSock == INVALID_SOCKET) {
        AppendLog(g_st.logPath, "HTTP ERROR: socket() failed");
        WSACleanup();
        return 1;
    }

    int opt = 1;
    setsockopt(listenSock, SOL_SOCKET, SO_REUSEADDR, (const char*)&opt, sizeof(opt));

    struct sockaddr_in addr = {};
    addr.sin_family = AF_INET;
    addr.sin_addr.s_addr = INADDR_ANY;
    addr.sin_port = htons((u_short)g_st.port);

    if (bind(listenSock, (struct sockaddr*)&addr, sizeof(addr)) == SOCKET_ERROR ||
        listen(listenSock, 16) == SOCKET_ERROR) {
        AppendLog(g_st.logPath, "HTTP ERROR: bind/listen failed on port " + std::to_string(g_st.port));
        closesocket(listenSock);
        WSACleanup();
        return 1;
    }

    std::string lanIp = DetectLanIp();
    AppendLog(g_st.logPath, "LOCAL WEB UI READY -> http://localhost:" + std::to_string(g_st.port) +
                            (lanIp.empty() ? "" : ("  (LAN/Phone: http://" + lanIp + ":" + std::to_string(g_st.port) + ")")));

    while (!InterlockedCompareExchange(&g_bStop, 0, 0)) {
        fd_set fds;
        FD_ZERO(&fds);
        FD_SET(listenSock, &fds);
        struct timeval tv = {0, 250000};
        int ready = select(0, &fds, NULL, NULL, &tv);
        if (ready > 0 && FD_ISSET(listenSock, &fds)) {
            SOCKET client = accept(listenSock, NULL, NULL);
            if (client != INVALID_SOCKET) {
                HandleHttpClient(client);
            }
        }
    }

    closesocket(listenSock);
    WSACleanup();
    return 0;
}

static DWORD WINAPI WatcherThread(LPVOID) {
    char modPath[MAX_PATH] = {0};
    GetModuleFileNameA(g_hSelf, modPath, MAX_PATH);
    std::string baseDir(modPath);
    size_t slash = baseDir.find_last_of("\\/");
    if (slash != std::string::npos) baseDir = baseDir.substr(0, slash);

    std::string iniPath = baseDir + "\\GHTrainingSubmitter.ini";
    std::string dataDir = baseDir + "\\DATA";
    CreateDirectoryA(dataDir.c_str(), NULL);
    std::string dumpsDir = dataDir + "\\DUMPS";
    CreateDirectoryA(dumpsDir.c_str(), NULL);
    std::string webDir = dataDir + "\\GHTRAINING\\web";

    char gameIniBuf[MAX_PATH] = {0}, assetsUrlBuf[512] = {0};
    int port = GetPrivateProfileIntA("LocalServer", "Port", 8765, iniPath.c_str());
    if (port <= 0 || port > 65535) port = 8765;
    bool onlyGuitar = GetPrivateProfileIntA("LocalServer", "OnlyGuitar", 1, iniPath.c_str()) != 0;
    bool checkUpdates = GetPrivateProfileIntA("Updates", "CheckForUpdates", 1, iniPath.c_str()) != 0;
    GetPrivateProfileStringA("Updates", "AssetsUrl", "https://rolandostar.github.io/ghtraining", assetsUrlBuf, sizeof(assetsUrlBuf), iniPath.c_str());
    GetPrivateProfileStringA("Logger", "GameIniPath", "", gameIniBuf, sizeof(gameIniBuf), iniPath.c_str());
    int pollMs = GetPrivateProfileIntA("Logger", "PollMs", 400, iniPath.c_str());
    if (pollMs < 150) pollMs = 400;

    std::string gameIni = gameIniBuf[0] ? std::string(gameIniBuf) : FindGHWTDEIni(baseDir);

    std::vector<InstalledSong> installedSongs;
    ScanModsDirRecursive(dataDir + "\\MODS", installedSongs, 0);
    std::string installedJson;
    std::string catalogHash = ComputeCatalogHashAndJson(installedSongs, installedJson);

    EnterCriticalSection(&g_cs);
    g_st.baseDir = baseDir;
    g_st.webDir = webDir;
    g_st.dumpsDir = dumpsDir;
    g_st.statePath = dumpsDir + "\\ghtraining_state.json";
    g_st.logPath = dumpsDir + "\\ghtraining_submitter.log";
    g_st.histPath = dumpsDir + "\\ghtraining_history.jsonl";
    g_st.gameIni = gameIni;
    g_st.port = port;
    g_st.pollMs = pollMs;
    g_st.onlyGuitar = onlyGuitar;
    g_st.checkForUpdates = checkUpdates;
    g_st.assetsUrl = Trim(assetsUrlBuf);
    g_st.catalogHash = catalogHash;
    g_st.installedSongsJson = installedJson;
    g_st.modFolders.clear();
    for (const auto& s : installedSongs) {
        g_st.modFolders[ToLowerAscii(s.song_key)] = s.folder;
    }
    g_st.lastWrittenCmdId = GetPrivateProfileIntA("GHTraining", "CmdSeq", 0, gameIni.c_str());
    LeaveCriticalSection(&g_cs);

    TrimLogIfOversized(g_st.logPath);
    AppendLog(g_st.logPath, std::string("Started GHTrainingSubmitter.asi v") + kAsiVersion + " (Local-First) | mods=" +
                            std::to_string(installedSongs.size()) + " | ini=" + gameIni + " | web=" + webDir);

    // Start embedded HTTP server once paths & catalog are ready
    g_hHttpThread = CreateThread(NULL, 0, HttpServerThread, NULL, 0, NULL);

    // Non-blocking one-shot update check (sets banner flag only; never auto-downloads without user click)
    CheckForAssetUpdatesOnce();

    char buf[2048] = {0};
    std::string lastRun, lastStatus, lastAckRaw;
    if (GetPrivateProfileStringA("GHTraining", "LastRun", "", buf, sizeof(buf), gameIni.c_str()) > 0) {
        lastRun = Trim(buf);
    }
    if (GetPrivateProfileStringA("GHTraining", "LastStatus", "", buf, sizeof(buf), gameIni.c_str()) > 0) {
        lastStatus = Trim(buf);
    }
    if (GetPrivateProfileStringA("GHTraining", "CmdAck", "", buf, sizeof(buf), gameIni.c_str()) > 0) {
        lastAckRaw = Trim(buf);
    }

    while (!InterlockedCompareExchange(&g_bStop, 0, 0)) {
        buf[0] = '\0';
        if (GetPrivateProfileStringA("GHTraining", "LastStatus", "", buf, sizeof(buf), gameIni.c_str()) > 0) {
            std::string stRaw = Trim(buf);
            if (!stRaw.empty() && stRaw != lastStatus) {
                lastStatus = stRaw;
                std::map<std::string, std::string> skv;
                if (ParseStatusLine(stRaw, skv)) {
                    EnterCriticalSection(&g_cs);
                    g_st.curState = skv["state"];
                    g_st.curTitle = skv["title"];
                    g_st.curArtist = skv["artist"];
                    g_st.curDiff = skv["diff"];
                    g_st.curPart = skv["part"];
                    LeaveCriticalSection(&g_cs);
                    AppendLog(g_st.logPath, "STATUS -> " + skv["state"] + (skv["title"].empty() ? "" : (" | " + skv["title"])));
                }
            }
        }

        buf[0] = '\0';
        if (GetPrivateProfileStringA("GHTraining", "CmdAck", "", buf, sizeof(buf), gameIni.c_str()) > 0) {
            std::string ackRaw = Trim(buf);
            if (!ackRaw.empty() && ackRaw != lastAckRaw) {
                lastAckRaw = ackRaw;
                size_t bar = ackRaw.find('|');
                if (bar != std::string::npos) {
                    int ackId = std::atoi(ackRaw.substr(0, bar).c_str());
                    std::string ackSt = Trim(ackRaw.substr(bar + 1));
                    EnterCriticalSection(&g_cs);
                    g_st.lastAckCmdId = ackId;
                    g_st.lastAckStatus = ackSt;
                    LeaveCriticalSection(&g_cs);
                    AppendLog(g_st.logPath, "CMD ACK -> id=" + std::to_string(ackId) + " status=" + ackSt);
                }
            }
        }

        buf[0] = '\0';
        if (GetPrivateProfileStringA("GHTraining", "LastRun", "", buf, sizeof(buf), gameIni.c_str()) > 0) {
            std::string raw = Trim(buf);
            if (!raw.empty() && raw != lastRun) {
                lastRun = raw;
                std::map<std::string, std::string> kv;
                if (ParseRunLine(raw, kv)) {
                    std::string part = ToLowerAscii(kv["part"]);
                    if (g_st.onlyGuitar && !part.empty() && part != "guitar") {
                        AppendLog(g_st.logPath, "Skipped non-guitar run (" + part + "): " + kv["title"]);
                    } else {
                        int won = std::atoi(kv["won"].c_str());
                        int hit = std::atoi(kv["notes_hit"].c_str());
                        int tot = std::atoi(kv["total_notes"].c_str());
                        int strk = std::atoi(kv["best_streak"].c_str());
                        int sco = std::atoi(kv["score"].c_str());
                        int sta = std::atoi(kv["stars"].c_str());
                        int sph = std::atoi(kv["sp_hit"].c_str());
                        int spt = std::atoi(kv["sp_tot"].c_str());
                        int bas = std::atoi(kv["base_score"].c_str());
                        char secBuf[2048] = {0};
                        GetPrivateProfileStringA("GHTraining", "LastSections", "", secBuf, sizeof(secBuf), gameIni.c_str());
                        std::string weakSecs = Trim(secBuf);

                        EnterCriticalSection(&g_cs);
                        g_st.runSeq++;
                        std::string runId = std::to_string((long long)std::time(NULL)) + "_" + std::to_string(g_st.runSeq);
                        LeaveCriticalSection(&g_cs);

                        char numBuf[384];
                        std::snprintf(numBuf, sizeof(numBuf),
                            "\"won\":%s,\"notes_hit\":%d,\"total_notes\":%d,\"best_streak\":%d,\"score\":%d,\"stars\":%d,\"sp_hit\":%d,\"sp_tot\":%d,\"base_score\":%d",
                            won ? "true" : "false", hit, tot, strk, sco, sta, sph, spt, bas);
                        std::string json = std::string("{\"run_id\":\"") + runId + "\"," + numBuf +
                            ",\"title\":\"" + JsonEscape(kv["title"]) + "\"" +
                            ",\"artist\":\"" + JsonEscape(kv["artist"]) + "\"" +
                            ",\"difficulty\":\"" + JsonEscape(kv["diff"]) + "\"" +
                            ",\"part\":\"" + JsonEscape(kv["part"]) + "\"" +
                            ",\"song_key\":\"" + JsonEscape(kv["song_key"]) + "\"" +
                            ",\"weak_sections\":\"" + JsonEscape(weakSecs) + "\"" +
                            ",\"mode\":\"auto\"}";

                        FILE* hf = std::fopen(g_st.histPath.c_str(), "ab");
                        if (hf) {
                            std::fprintf(hf, "%s\n", json.c_str());
                            std::fclose(hf);
                        }

                        EnterCriticalSection(&g_cs);
                        g_st.recentRunsJson.push_back(json);
                        if (g_st.recentRunsJson.size() > 25) {
                            g_st.recentRunsJson.erase(g_st.recentRunsJson.begin());
                        }
                        LeaveCriticalSection(&g_cs);

                        AppendLog(g_st.logPath, "CAPTURED RUN " + runId + " | " + kv["title"] +
                                                " (" + kv["diff"] + ") " + std::to_string(hit) + "/" + std::to_string(tot));
                    }
                }
            }
        }
        Sleep(g_st.pollMs);
    }
    return 0;
}

BOOL WINAPI DllMain(HINSTANCE hinstDLL, DWORD fdwReason, LPVOID lpvReserved) {
    if (fdwReason == DLL_PROCESS_ATTACH) {
        g_hSelf = hinstDLL;
        InitializeCriticalSection(&g_cs);
        DisableThreadLibraryCalls(hinstDLL);
        g_hWatcherThread = CreateThread(NULL, 0, WatcherThread, NULL, 0, NULL);
    } else if (fdwReason == DLL_PROCESS_DETACH) {
        InterlockedExchange(&g_bStop, 1);
        if (lpvReserved == NULL) {
            if (g_hHttpThread) {
                WaitForSingleObject(g_hHttpThread, 1000);
                CloseHandle(g_hHttpThread);
                g_hHttpThread = NULL;
            }
            if (g_hWatcherThread) {
                WaitForSingleObject(g_hWatcherThread, 1000);
                CloseHandle(g_hWatcherThread);
                g_hWatcherThread = NULL;
            }
            DeleteCriticalSection(&g_cs);
        }
    }
    return TRUE;
}
