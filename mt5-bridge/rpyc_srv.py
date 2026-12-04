from rpyc.core import SlaveService
from rpyc.utils.server import ThreadedServer

if __name__ == "__main__":
    ThreadedServer(
        SlaveService,
        hostname="0.0.0.0",
        port=8002,
        protocol_config={"allow_public_attrs": True, "allow_all_attrs": True},
    ).start()
