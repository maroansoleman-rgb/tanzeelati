import subprocess
from flask import Flask

app = Flask(__name__)
SECRET_KEY = "demo-flask-secret-key-0000"


@app.route("/run")
def run():
    return subprocess.check_output("ls", shell=True)


if __name__ == "__main__":
    app.run(debug=True)
