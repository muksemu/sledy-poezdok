import base64
import binascii
import hashlib
import hmac
import json
import os
import re
import secrets
import sqlite3
from datetime import datetime, timedelta, timezone
from http import cookies
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parent
DB_PATH = Path(os.environ.get('TRAVEL_DB', ROOT / 'travel.db'))
PORT = int(os.environ.get('PORT', '8000'))
HOST = os.environ.get('HOST', '127.0.0.1')
LANDMARKS = [
    {'id':'landmark:red-square','name':'Красная площадь','display':'Красная площадь, Москва','lat':55.753985,'lng':37.620445},
    {'id':'landmark:sparrow-hills-viewpoint','name':'Воробьёвы горы — смотровая площадка','display':'Смотровая площадка, Воробьёвы горы, Москва','lat':55.709382,'lng':37.542243},
    {'id':'landmark:vdnh','name':'ВДНХ','display':'ВДНХ, Москва','lat':55.8261,'lng':37.6377},
]


def database():
    db = sqlite3.connect(DB_PATH, timeout=10)
    db.row_factory = sqlite3.Row
    db.execute('PRAGMA foreign_keys=ON')
    return db


def initialize():
    with database() as db:
        db.executescript('''
        CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, username TEXT UNIQUE COLLATE NOCASE NOT NULL, email TEXT UNIQUE COLLATE NOCASE NOT NULL, password TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS profile_photos(user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, image BLOB NOT NULL);
        CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS friendships(sender INTEGER NOT NULL REFERENCES users(id), receiver INTEGER NOT NULL REFERENCES users(id), status TEXT NOT NULL CHECK(status IN ('pending','accepted')), PRIMARY KEY(sender, receiver), CHECK(sender != receiver));
        CREATE TABLE IF NOT EXISTS visits(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, place_id TEXT NOT NULL, name TEXT NOT NULL, lat REAL NOT NULL, lng REAL NOT NULL, date TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', shared INTEGER NOT NULL DEFAULT 0 CHECK(shared IN (0,1)));
        CREATE TABLE IF NOT EXISTS trips(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, title TEXT NOT NULL, start_date TEXT NOT NULL, end_date TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', shared INTEGER NOT NULL DEFAULT 0 CHECK(shared IN (0,1)));
        CREATE TABLE IF NOT EXISTS trip_visits(trip_id INTEGER NOT NULL REFERENCES trips(id) ON DELETE CASCADE, visit_id INTEGER NOT NULL REFERENCES visits(id) ON DELETE CASCADE, position INTEGER NOT NULL, PRIMARY KEY(trip_id,visit_id));
        ''')


def hash_password(password):
    salt = secrets.token_hex(16)
    digest = hashlib.pbkdf2_hmac('sha256', password.encode(), bytes.fromhex(salt), 260000).hex()
    return salt + ':' + digest


def verify_password(password, stored):
    salt, digest = stored.split(':', 1)
    actual = hashlib.pbkdf2_hmac('sha256', password.encode(), bytes.fromhex(salt), 260000).hex()
    return hmac.compare_digest(actual, digest)


def session_hash(token):
    return hashlib.sha256(token.encode()).hexdigest()


class Handler(BaseHTTPRequestHandler):
    def respond(self, status, data, cookie=None):
        payload = json.dumps(data, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        if cookie:
            self.send_header('Set-Cookie', cookie)
        self.end_headers()
        self.wfile.write(payload)

    def read_json(self):
        length = int(self.headers.get('Content-Length', '0'))
        if length > (1500000 if urlparse(self.path).path == '/api/profile/photo' else 100000):
            raise ValueError('Слишком большой запрос')
        data = json.loads(self.rfile.read(length) or b'{}')
        if not isinstance(data, dict):
            raise ValueError('Некорректные данные')
        return data

    def current_user(self, db):
        jar = cookies.SimpleCookie()
        try:
            jar.load(self.headers.get('Cookie', ''))
            token = jar['session'].value
        except (KeyError, cookies.CookieError):
            return None
        return db.execute('SELECT users.id, users.username, users.email FROM sessions JOIN users ON users.id=sessions.user_id WHERE sessions.token=? AND sessions.expires>?', (session_hash(token), datetime.now(timezone.utc).isoformat())).fetchone()

    def require_origin(self):
        origin = self.headers.get('Origin')
        if origin and urlparse(origin).netloc != self.headers.get('Host'):
            raise ValueError('Недопустимый источник запроса')

    def cookie_for(self, db, user_id):
        token = secrets.token_urlsafe(32)
        expiry = (datetime.now(timezone.utc) + timedelta(days=7)).isoformat()
        db.execute('INSERT INTO sessions VALUES (?, ?, ?)', (session_hash(token), user_id, expiry))
        return 'session=' + token + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800' + ('; Secure' if os.environ.get('COOKIE_SECURE') == '1' else '')

    def do_GET(self):
        path = urlparse(self.path).path
        static_files = {'/landscape.jpg': ('landscape.jpg', 'image/jpeg'), '/profile': ('profile.html', 'text/html; charset=utf-8'), '/profile.js': ('profile.js', 'text/javascript; charset=utf-8'), '/': ('index.html', 'text/html; charset=utf-8'), '/app.js': ('app.js', 'text/javascript; charset=utf-8'), '/share.js': ('share.js', 'text/javascript; charset=utf-8'), '/style.css': ('style.css', 'text/css; charset=utf-8'), '/leaflet/leaflet.js': ('leaflet/leaflet.js', 'text/javascript; charset=utf-8'), '/leaflet/leaflet.css': ('leaflet/leaflet.css', 'text/css; charset=utf-8')}
        for font in ('Manrope-Regular.ttf', 'Manrope-Bold.ttf', 'Caveat-Bold.ttf'):
            static_files['/fonts/' + font] = ('fonts/' + font, 'font/ttf')
        for image in ('marker-icon.png', 'marker-icon-2x.png', 'marker-shadow.png', 'layers.png', 'layers-2x.png'):
            static_files['/leaflet/images/' + image] = ('leaflet/images/' + image, 'image/png')
        if path in static_files:
            filename, content_type = static_files[path]
            data = (ROOT / 'static' / filename).read_bytes()
            self.send_response(200)
            self.send_header('Content-Type', content_type)
            self.send_header('X-Content-Type-Options', 'nosniff')
            self.end_headers()
            self.wfile.write(data)
            return
        with database() as db:
            user = self.current_user(db)
            if path == '/api/me':
                details = dict(user) if user else None
                if details:
                    details['hasPhoto'] = bool(db.execute('SELECT 1 FROM profile_photos WHERE user_id=?', (user['id'],)).fetchone())
                return self.respond(200, {'user': details})
            if not user:
                return self.respond(401, {'error': 'Войдите в аккаунт'})
            uid = user['id']
            if path == '/api/profile/photo':
                photo = db.execute('SELECT image FROM profile_photos WHERE user_id=?', (uid,)).fetchone()
                if not photo:
                    return self.respond(404, {'error':'Фотография не найдена'})
                self.send_response(200)
                self.send_header('Content-Type', 'image/jpeg')
                self.send_header('Cache-Control', 'no-store')
                self.send_header('X-Content-Type-Options', 'nosniff')
                self.end_headers()
                self.wfile.write(photo['image'])
                return
            if path == '/api/visits':
                rows = db.execute('SELECT id, place_id AS placeId, name, lat, lng, date, note, shared FROM visits WHERE user_id=? ORDER BY date DESC, id DESC', (uid,)).fetchall()
                return self.respond(200, {'visits': [dict(row) for row in rows]})
            if path in ('/api/trips', '/api/friend-trips'):
                if path == '/api/trips':
                    rows = db.execute('SELECT t.*, u.username FROM trips t JOIN users u ON u.id=t.user_id WHERE t.user_id=? ORDER BY t.start_date DESC,t.id DESC', (uid,)).fetchall()
                else:
                    rows = db.execute("""SELECT t.*,u.username FROM trips t JOIN users u ON u.id=t.user_id WHERE t.shared=1 AND EXISTS(SELECT 1 FROM friendships f WHERE f.status='accepted' AND ((f.sender=? AND f.receiver=t.user_id) OR (f.receiver=? AND f.sender=t.user_id))) ORDER BY t.start_date DESC,t.id DESC""", (uid,uid)).fetchall()
                result = []
                for row in rows:
                    trip = dict(row)
                    trip['visits'] = [dict(v) for v in db.execute('SELECT v.id,v.place_id AS placeId,v.name,v.lat,v.lng,v.date,v.note,v.shared FROM trip_visits tv JOIN visits v ON v.id=tv.visit_id WHERE tv.trip_id=? ORDER BY tv.position', (row['id'],))]
                    result.append(trip)
                return self.respond(200, {'trips':result})
            if path == '/api/friends':
                rows = db.execute('''SELECT f.sender, f.receiver, f.status, u.id, u.username FROM friendships f JOIN users u ON u.id=CASE WHEN f.sender=? THEN f.receiver ELSE f.sender END WHERE f.sender=? OR f.receiver=? ORDER BY u.username''', (uid, uid, uid)).fetchall()
                return self.respond(200, {'friends': [{'id': r['id'], 'username': r['username'], 'status': ('friend' if r['status']=='accepted' else 'outgoing' if r['sender']==uid else 'incoming')} for r in rows]})
            if path == '/api/friend-visits':
                rows = db.execute('''SELECT v.id, v.name, v.lat, v.lng, v.date, v.note, u.username FROM visits v JOIN users u ON u.id=v.user_id WHERE v.shared=1 AND EXISTS(SELECT 1 FROM friendships f WHERE f.status='accepted' AND ((f.sender=? AND f.receiver=v.user_id) OR (f.receiver=? AND f.sender=v.user_id))) ORDER BY v.date DESC, v.id DESC''', (uid, uid)).fetchall()
                return self.respond(200, {'visits': [dict(row) for row in rows]})
        self.respond(404, {'error': 'Страница не найдена'})

    def do_POST(self):
        try:
            self.require_origin()
            data = self.read_json()
            path = urlparse(self.path).path
            with database() as db:
                if path == '/api/register':
                    username = str(data.get('username', '')).strip()
                    email = str(data.get('email', '')).strip().lower()
                    password = str(data.get('password', ''))
                    if not re.fullmatch(r'[A-Za-z0-9_]{3,24}', username):
                        raise ValueError('Логин: 3–24 латинские буквы, цифры или знак подчёркивания')
                    if len(email)>254 or not re.fullmatch(r'[^\s@]+@[^\s@]+\.[^\s@]+', email):
                        raise ValueError('Введите корректную почту')
                    if not 8 <= len(password) <= 128:
                        raise ValueError('Пароль должен содержать от 8 до 128 символов')
                    try:
                        cur = db.execute('INSERT INTO users(username,email,password) VALUES (?,?,?)', (username,email,hash_password(password)))
                    except sqlite3.IntegrityError:
                        raise ValueError('Этот логин или почта уже заняты')
                    cookie = self.cookie_for(db,cur.lastrowid)
                    db.commit()
                    return self.respond(201, {'ok':True}, cookie)
                if path == '/api/login':
                    identifier = str(data.get('login', '')).strip()
                    row = db.execute('SELECT * FROM users WHERE username=? COLLATE NOCASE OR email=? COLLATE NOCASE', (identifier,identifier)).fetchone()
                    if not row or not verify_password(str(data.get('password','')), row['password']):
                        return self.respond(401, {'error':'Неверный логин, почта или пароль'})
                    cookie = self.cookie_for(db,row['id'])
                    db.commit()
                    return self.respond(200, {'ok':True}, cookie)
                user = self.current_user(db)
                if not user:
                    return self.respond(401, {'error':'Войдите в аккаунт'})
                uid=user['id']
                if path == '/api/logout':
                    jar = cookies.SimpleCookie(self.headers.get('Cookie',''))
                    if 'session' in jar:
                        db.execute('DELETE FROM sessions WHERE token=?',(session_hash(jar['session'].value),))
                    db.commit()
                    return self.respond(200, {'ok':True}, 'session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0')
                if path == '/api/places/search':
                    query = str(data.get('query','')).strip()
                    if not 2 <= len(query) <= 150: raise ValueError('Введите название места или адрес')
                    words = [word for word in re.split(r'[\s,]+', query.casefold().replace('ё','е')) if word]
                    matches = [p for p in LANDMARKS if all(word in p['display'].casefold().replace('ё','е') for word in words)]
                    return self.respond(200, {'places': matches, 'searchUrl': os.environ.get('GEOCODER_URL','https://photon.komoot.io/api/')})
                elif path == '/api/profile/photo':
                    encoded = data.get('image')
                    if encoded is None:
                        db.execute('DELETE FROM profile_photos WHERE user_id=?', (uid,))
                    else:
                        if not isinstance(encoded, str) or len(encoded) > 1400000:
                            raise ValueError('Фотография слишком большая')
                        try:
                            image = base64.b64decode(encoded, validate=True)
                        except (binascii.Error, ValueError):
                            raise ValueError('Не удалось прочитать фотографию')
                        if len(image) > 1000000 or not image.startswith(b'\xff\xd8\xff'):
                            raise ValueError('Нужна фотография в формате JPEG размером до 1 МБ')
                        db.execute('INSERT INTO profile_photos(user_id,image) VALUES (?,?) ON CONFLICT(user_id) DO UPDATE SET image=excluded.image', (uid, image))
                elif path == '/api/profile/username':
                    username = str(data.get('username', '')).strip()
                    if not re.fullmatch(r'[A-Za-z0-9_]{3,24}', username):
                        raise ValueError('Логин: 3–24 латинские буквы, цифры или знак подчёркивания')
                    try:
                        db.execute('UPDATE users SET username=? WHERE id=?', (username, uid))
                    except sqlite3.IntegrityError:
                        raise ValueError('Этот логин уже занят')
                elif path == '/api/profile/password':
                    row = db.execute('SELECT password FROM users WHERE id=?', (uid,)).fetchone()
                    current = str(data.get('currentPassword', ''))
                    new = str(data.get('newPassword', ''))
                    if not verify_password(current, row['password']):
                        raise ValueError('Неверный текущий пароль')
                    if not 8 <= len(new) <= 128:
                        raise ValueError('Новый пароль должен содержать от 8 до 128 символов')
                    db.execute('UPDATE users SET password=? WHERE id=?', (hash_password(new), uid))
                    jar = cookies.SimpleCookie(self.headers.get('Cookie', ''))
                    current_token = session_hash(jar['session'].value)
                    db.execute('DELETE FROM sessions WHERE user_id=? AND token<>?', (uid, current_token))
                elif path == '/api/friends/remove':
                    friend_id = int(data.get('id', 0))
                    cur = db.execute('DELETE FROM friendships WHERE (sender=? AND receiver=?) OR (sender=? AND receiver=?)', (uid, friend_id, friend_id, uid))
                    if not cur.rowcount:
                        raise ValueError('Дружба или заявка не найдена')
                elif path == '/api/friends/request':
                    target = db.execute('SELECT id FROM users WHERE username=? COLLATE NOCASE',(str(data.get('username','')).strip(),)).fetchone()
                    if not target: raise ValueError('Пользователь с таким логином не найден')
                    if target['id']==uid: raise ValueError('Нельзя добавить себя')
                    existing=db.execute('SELECT * FROM friendships WHERE (sender=? AND receiver=?) OR (sender=? AND receiver=?)',(uid,target['id'],target['id'],uid)).fetchone()
                    if existing: raise ValueError('Заявка уже отправлена или пользователь уже в друзьях')
                    db.execute('INSERT INTO friendships VALUES (?,?,?)',(uid,target['id'],'pending'))
                elif path == '/api/friends/accept':
                    sender=int(data.get('id',0))
                    cur=db.execute("UPDATE friendships SET status='accepted' WHERE sender=? AND receiver=? AND status='pending'",(sender,uid))
                    if not cur.rowcount: raise ValueError('Заявка не найдена')
                elif path == '/api/trips/save':
                    title = str(data.get('title','')).strip()
                    description = str(data.get('description','')).strip()
                    start = str(data.get('startDate',''))
                    end = str(data.get('endDate',''))
                    if not title or len(title)>100 or len(description)>1000:
                        raise ValueError('Введите название поездки до 100 символов')
                    datetime.strptime(start,'%Y-%m-%d')
                    datetime.strptime(end,'%Y-%m-%d')
                    if start > end:
                        raise ValueError('Дата окончания должна быть не раньше даты начала')
                    raw_ids = data.get('visitIds',[])
                    if not isinstance(raw_ids,list) or len(raw_ids)>200:
                        raise ValueError('Проверьте список остановок')
                    ids = []
                    for entry in raw_ids:
                        if isinstance(entry, dict):
                            name=str(entry.get('name','')).strip()
                            place_id=str(entry.get('placeId','')).strip()
                            note=str(entry.get('note','')).strip()
                            visit_date=str(entry.get('date',''))
                            lat=float(entry.get('lat')); lng=float(entry.get('lng'))
                            if not name or len(name)>100 or not place_id or len(place_id)>150 or len(note)>500 or not -90<=lat<=90 or not -180<=lng<=180:
                                raise ValueError('Проверьте место и координаты визита')
                            datetime.strptime(visit_date,'%Y-%m-%d')
                            visit_id=db.execute('INSERT INTO visits(user_id,place_id,name,lat,lng,date,note,shared) VALUES (?,?,?,?,?,?,?,0)',(uid,place_id,name,lat,lng,visit_date,note)).lastrowid
                        else:
                            visit_id=int(entry)
                            if not db.execute('SELECT id FROM visits WHERE id=? AND user_id=?',(visit_id,uid)).fetchone():
                                raise ValueError('Одна из остановок недоступна')
                        if visit_id in ids: raise ValueError('Один визит можно добавить в поездку только один раз')
                        ids.append(visit_id)
                    shared = 1 if data.get('shared') is True else 0
                    trip_id = data.get('id')
                    if trip_id:
                        cur = db.execute('UPDATE trips SET title=?,start_date=?,end_date=?,description=?,shared=? WHERE id=? AND user_id=?',(title,start,end,description,shared,int(trip_id),uid))
                        if not cur.rowcount: raise ValueError('Поездка не найдена')
                        trip_id=int(trip_id)
                        db.execute('DELETE FROM trip_visits WHERE trip_id=?',(trip_id,))
                    else:
                        trip_id=db.execute('INSERT INTO trips(user_id,title,start_date,end_date,description,shared) VALUES (?,?,?,?,?,?)',(uid,title,start,end,description,shared)).lastrowid
                    db.executemany('INSERT INTO trip_visits(trip_id,visit_id,position) VALUES (?,?,?)',[(trip_id,visit_id,i) for i,visit_id in enumerate(ids)])
                elif path == '/api/trips/delete':
                    cur=db.execute('DELETE FROM trips WHERE id=? AND user_id=?',(int(data.get('id',0)),uid))
                    if not cur.rowcount: raise ValueError('Поездка не найдена')
                elif path == '/api/visits/save':
                    name=str(data.get('name','')).strip(); place_id=str(data.get('placeId','')).strip()
                    note=str(data.get('note','')).strip(); date=str(data.get('date',''))
                    lat=float(data.get('lat')); lng=float(data.get('lng'))
                    if not name or len(name)>100 or not place_id or len(place_id)>150 or len(note)>500 or not -90<=lat<=90 or not -180<=lng<=180: raise ValueError('Проверьте место и координаты')
                    datetime.strptime(date,'%Y-%m-%d')
                    shared=1 if data.get('shared') is True else 0
                    visit_id=data.get('id')
                    if visit_id:
                        cur=db.execute('UPDATE visits SET place_id=?,name=?,lat=?,lng=?,date=?,note=?,shared=? WHERE id=? AND user_id=?',(place_id,name,lat,lng,date,note,shared,int(visit_id),uid))
                        if not cur.rowcount: raise ValueError('Визит не найден')
                    else:
                        db.execute('INSERT INTO visits(user_id,place_id,name,lat,lng,date,note,shared) VALUES (?,?,?,?,?,?,?,?)',(uid,place_id,name,lat,lng,date,note,shared))
                elif path == '/api/visits/delete':
                    db.execute('DELETE FROM visits WHERE id=? AND user_id=?',(int(data.get('id',0)),uid))
                else:
                    return self.respond(404, {'error':'Запрос не найден'})
                db.commit()
                return self.respond(200, {'ok':True})
        except (ValueError, TypeError, json.JSONDecodeError) as exc:
            return self.respond(400, {'error': str(exc) or 'Некорректные данные'})


if __name__ == '__main__':
    initialize()
    print(f'Откройте http://{HOST}:{PORT}', flush=True)
    ThreadingHTTPServer((HOST,PORT),Handler).serve_forever()
