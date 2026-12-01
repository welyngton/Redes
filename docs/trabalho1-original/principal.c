#include "msg.h"
#include "raw_socket.h"
#include <pthread.h>
#include <string.h>

int sock;

void exec_comando(msg *m){
	char comando[3];
	int i=0;
	
	for(i=0; i<3; i++){
		comando[i]=m->dados[i];
	}
	printf("comando em exec_fncao= %s\n",comando);
	if(strcmp(comando,"ls")==0){
		system (m->dados);
	}else{
		if(strcmp(comando,"cd")==0){
			printf("cd\n");
		}else{
			if(strcmp(comando,"get")==0){
				printf("get\n");
			}else{
				if(strcmp(comando,"put")==0){
					printf("put\n");
				}else{
					if(strcmp(comando,"lls")==0){
						system ("ls");
					}else{
						if(strcmp(comando,"lcd")==0){
							printf("lcd\n");
						}else{
							printf("Comando invalido!\n");
						}
					}
				}
			}
		}
	}
}

//recebe uma msg e analiza o tipo dela.
//apos isso realiza uma tarefa de acordo com o tipo.
void dec_tipo_msg(msg *m){
	 
	 switch (m->tipo){
		case 0:
			printf("Nack\n");
			break;
		case 1:
			printf("Ack\n");
			break;
		case 2:
			printf("Dados\n");
			break;
		case 7:
			printf("Comando\n");
			exec_comando(m);
			break;
		case 9:
			printf("Mostra na tela\n");
			break;
		case 13://D
			printf("Descritor de arquivo\n");
			break;
		case 14://E
			printf("Erro\n");
			break;
		case 15://F
			printf("Fim de transmissao\n");
			break;
			
		default:
			printf("nenhum\n");
			
	}
	 		
}

void limpa_dados(unsigned char dados[256]){
	int i=0;
	
	for(i=0; i<256; i++){
		dados[i]='\0';
	}
}

//funcao para escutar
void* escuta(){
	
	msg *m= malloc(sizeof(struct msg));
	while(1==1){
		
		recv(sock,&m->marca,1,0);
		if(m->marca == 99){
			recv(sock,&m->tamanho,1,0);
			recv(sock,(&m->tamanho)+1,1,0);
			recv(sock,&m->dados,m->tamanho,0);
			recv(sock,&m->paridade,1,0);
			
			printf("marca-> %d\n",m->marca);
			printf("tamanho-> %d\n",m->tamanho);
			printf("seq-> %d\n",m->seq);
			printf("tipo-> %d\n",m->tipo);
			printf("dados-> %s\n",m->dados);
			printf("paridade-> %d\n",m->paridade);
			if(paridade(m) == 1){
				printf("paridade OK!\n");
				dec_tipo_msg(m);
			}else{
				printf("ERRO!\n");
			}
			printf("\n\n");
			//abaixo liberamos 'm' da memoria e limpamo o campo de dados(BUG)..
			limpa_dados(m->dados);
			free(m);
			m= malloc(sizeof(struct msg));
		}
	}
}

//executa como servidor
void servidor(){
	//cria a thread para ficar escutando as msgs
	int iret;
	pthread_t thread;
	iret=pthread_create(&thread,NULL,escuta,NULL);
	
	while(1==1);


}

//executa como cliente
void cliente (){
	char comando[3];
	int i=0;
	
	//cria a thread para ficar escutando as msgs
	int iret;
	pthread_t thread;
	iret=pthread_create(&thread,NULL,escuta,NULL);
	
	//envia um ls...
	
	msg *m = malloc(sizeof(struct msg));
	
	while(1==1){
	    
		m->marca=99;						//marca da msg...eh um numero aleatorio...mas deve ser o mesmo sempre.. =]
		m->seq=0;							//
 		m->tipo=7;							//tipo 7 = execucao
		printf("Entre com o comando: ");
		scanf("%s",m->dados);
		strcpy(m->dados,"ls -l");
		m->tamanho= strlen(m->dados);
		m->paridade=calc_paridade(m);		//calcula a paridade da mensagem
		
		
		for(i=0; i<3; i++){
			comando[i]=m->dados[i];
		}
			comando[3]='\0';
		
		printf("cmc->%s\n",comando);
		if(strcmp(comando,"lls")==0){
			printf("entrou no if\n");
			exec_comando(m);
		}else if(strcmp(comando, "lcd")==0){
			exec_comando(m);
		}else{
			send(sock,&m->marca,1,0);			//envia a marca
			send(sock,&m->tamanho,1,0);			//envia o tamanho da msg
			send(sock,(&m->tamanho)+1,1,0);		//envia o byte equivalente ao campo "seq" e "tipo"...que eh o proximo byte depois do "tamanho"
			send(sock,&m->dados,m->tamanho,0);	//envia o campo de dados
			send(sock,&m->paridade,1,0);		//envia a paridade
		}
	}
}

int main(){
	int opcao;
	
	sock=RawSocket("eth0");
	printf("socket -> %d\n",sock);
	
	printf("Escolha uma opcao:\n");
	printf("1 - Servidor.\n");
	printf("2 - Cliente.\n");
	scanf("%d",&opcao);
	printf("\n");
	
	if (opcao == 1){
		servidor();
	}else{
		if (opcao == 2){
			cliente();
		}else{
			printf("Opcao invalida!\n");
		}
	}



}
