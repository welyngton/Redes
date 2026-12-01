#include "msg.h"

//calcula a paridade de uma mensagem
unsigned char calc_paridade(msg *m){
	unsigned char p;
	unsigned char aux;
	int i=0;	
	aux= m->seq;
	aux <<4;
	aux =aux+m->tipo;
	
	p= m->marca ^ m->tamanho;
	p= p ^ aux;
	
	for(i=0; i<m->tamanho ;i++){
		p= p ^ m->dados[i];
	}
	return p;
}

//retorna 1 se a mensagem estiver OK
unsigned char paridade(msg *m){
	unsigned char p;
	unsigned char aux;
	int i=0;	
	aux= m->seq;
	aux <<4;
	aux =aux+m->tipo;
	
	p= m->marca ^ m->tamanho;
	p= p ^ aux;
	
	for(i=0; i<m->tamanho ;i++){
		p= p ^ m->dados[i];
	}
	
	p= p ^ m->paridade;
	if (p == 0)
		return 1;
	else
		return -1;
}
