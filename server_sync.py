from flask import Flask, request, jsonify
app = Flask(__name__)

@app.route('/sync', methods=['POST'])
def sync():
    payload = request.get_json()
    # payload['actions'] -> lista de ações do cliente. grave no banco, processe, ack.
    # aqui apenas respondemos OK
    try:
        actions = payload.get('actions', [])
        # TODO: processar
        return jsonify({'ok': True, 'received': len(actions)})
    except Exception as e:
        return jsonify({'ok': False, 'error': str(e)}), 500

if __name__ == '__main__':
    app.run(host='0.0.0.0', port=5000)
