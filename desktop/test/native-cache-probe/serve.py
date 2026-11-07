"""Bounded, loopback-only engine fixture. No API, account or daily app data."""
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
import os

worker = b"""
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', event => {
  if (event.request.mode !== 'navigate') return;
  event.respondWith(caches.open('nessie-probe-document').then(async cache => {
    const saved = await cache.match('/');
    if (saved) return saved;
    const response = await fetch(event.request);
    await cache.put('/', response.clone());
    return response;
  }));
});
"""


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        status = 200
        body = worker if self.path == '/sw.js' else b'<!doctype html><title>Nessie cache probe</title><p>Native cache probe</p>'
        self.send_response(status)
        self.send_header('Content-Type', 'text/javascript' if self.path == '/sw.js' else 'text/html')
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)
        print(json.dumps({'path': self.path, 'bytes': len(body)}), flush=True)


HTTPServer(('127.0.0.1', int(os.environ['NESSIE_CACHE_PROBE_PORT'])), Handler).serve_forever()
