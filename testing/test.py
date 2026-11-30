from unittest import TestCase
from threading import Thread
import requests
import urllib3

# Disable SSL warnings for self-signed certificates
urllib3.disable_warnings(urllib3.exceptions.InsecureRequestWarning)

base_url = "https://localhost"


def create(url, batch=""):
    for i in range(30):
        res = requests.post(url=base_url + "/shorten", json={"url": url}, verify=False)

        print(batch, f"=={i}==", res.status_code, res.json())


def bulk_insert():
    l = ['https://google.com', 'https://youtube.com', 'https://fb.com', 'https://instagram.com']
    
    for i in range(100):
        url = l[i%4]
        t = Thread(target=create, args=(url, f"Batch {i}"))
        t.start()
        t.join()


bulk_insert()
res = requests.post(url=base_url + "/shorten", json={"url": "https://google.com"}, verify=False)

print(res.status_code, res.json())
# req = requests.get(base_url, verify=False)

# print(req.json())

