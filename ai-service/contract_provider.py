"""Run the real analysis HTTP handler with a deterministic model for Pact verification."""
import os
import socket
from types import SimpleNamespace

os.environ['AI_SERVICE_TOKEN'] = 'contract-fixture'

import uvicorn
import server
from test_server import FakeSentimentModel, fake_tokenizer


class FixtureChat:
    def prepare(self, corpus):
        pass


server.app.state.sentiment = (fake_tokenizer, FakeSentimentModel({}), 128)
server.app.state.aspect = None
server.app.state.risk = None
server.app.state.relevance = None
server.app.state.chat = FixtureChat()

if __name__ == '__main__':
    with socket.socket() as sock:
        sock.bind((os.environ.get('CONTRACT_HOST', '127.0.0.1'), int(os.environ.get('CONTRACT_PORT', '0'))))
        sock.listen(128)
        print('CONTRACT_PORT=' + str(sock.getsockname()[1]), flush=True)
        uvicorn.Server(uvicorn.Config(server.app, lifespan='off', log_level='warning')).run(sockets=[sock])
