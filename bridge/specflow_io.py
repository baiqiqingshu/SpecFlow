import sys, os, json, base64, errno

OUT = sys.stdout.buffer
IN = sys.stdin.buffer
BIN = getattr(os, 'O_BINARY', 0)


def put(obj):
    OUT.write(json.dumps(obj, ensure_ascii=False, separators=(',', ':')).encode('utf-8', 'replace') + b'\n')
    OUT.flush()


def fail(rid, e):
    code = errno.errorcode.get(getattr(e, 'errno', None) or 0, 'EIO') if isinstance(e, OSError) else 'EIO'
    if isinstance(e, FileNotFoundError):
        code = 'ENOENT'
    elif isinstance(e, FileExistsError):
        code = 'EEXIST'
    elif isinstance(e, PermissionError):
        code = 'EACCES'
    elif isinstance(e, IsADirectoryError):
        code = 'EISDIR'
    return {'id': rid, 'ok': False, 'code': code, 'error': str(e)}


def encode(data, enc):
    return base64.b64encode(data).decode('ascii') if enc == 'base64' else data.decode('utf-8', 'replace')


def read_one(path, enc):
    with open(path, 'rb') as f:
        data = f.read()
    return {'data': encode(data, enc), 'size': len(data)}


def write_one(req):
    path = req['path']
    enc = req.get('enc', 'utf8')
    raw = req.get('data', '')
    data = base64.b64decode(raw) if enc == 'base64' else raw.encode('utf-8', 'replace')
    flag = req.get('flag', 'w')
    mode = req.get('mode', 0o666)
    flags = os.O_WRONLY | os.O_CREAT | BIN
    flags |= os.O_APPEND if flag.startswith('a') else os.O_TRUNC
    if 'x' in flag:
        flags |= os.O_EXCL
    if req.get('atomic') and flag == 'w':
        tmp = '%s.%d.tmp' % (path, os.getpid())
        fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC | BIN, mode)
        try:
            with os.fdopen(fd, 'wb') as f:
                f.write(data)
            os.replace(tmp, path)
        except BaseException:
            try:
                os.unlink(tmp)
            except OSError:
                pass
            raise
    else:
        fd = os.open(path, flags, mode)
        with os.fdopen(fd, 'wb') as f:
            f.write(data)
    return {'size': len(data)}


def handle(req):
    rid = req.get('id')
    op = req.get('op')
    try:
        if op == 'ping':
            return {'id': rid, 'ok': True, 'version': sys.version.split()[0], 'pid': os.getpid()}
        if op == 'read':
            return {'id': rid, 'ok': True, **read_one(req['path'], req.get('enc', 'utf8'))}
        if op == 'readMany':
            enc = req.get('enc', 'utf8')
            files = {}
            for p in req.get('paths', []):
                try:
                    files[p] = read_one(p, enc)
                except Exception as e:
                    r = fail(rid, e)
                    files[p] = {'error': r['error'], 'code': r['code']}
            return {'id': rid, 'ok': True, 'files': files}
        if op == 'write':
            return {'id': rid, 'ok': True, **write_one(req)}
        return {'id': rid, 'ok': False, 'code': 'EINVAL', 'error': '未知操作: %s' % op}
    except Exception as e:
        return fail(rid, e)


def main():
    while True:
        line = IN.readline()
        if not line:
            break
        line = line.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
        except Exception as e:
            put({'id': None, 'ok': False, 'code': 'EINVAL', 'error': '请求解析失败: %s' % e})
            continue
        if req.get('op') == 'exit':
            put({'id': req.get('id'), 'ok': True})
            break
        put(handle(req))


if __name__ == '__main__':
    try:
        main()
    except (KeyboardInterrupt, BrokenPipeError):
        pass
